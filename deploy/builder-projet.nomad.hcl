# builder-projet.nomad.hcl : atelier d'UN projet Veridian Builder (un démon + aperçu Next.js, dans un conteneur).
#
# Job paramétré, dispatché par l'application Builder (orchestrateur, apps/web/client/src/server/atelier) par la Task API
# de Nomad, avec l'identité de la tâche `builder` : aucun jeton rangé. Une instance par projet vivant.
#   - méta `projet` : identifiant du projet (UUID, validé côté Builder avant tout dispatch)
#   - payload : la clé dérivée du projet (HMAC de ATELIER_SECRET), jamais le secret maître
# Arrêt : le démon sort en 0 après une période d'inactivité (ATELIER_IDLE_MIN), le job batch se termine et n'est pas relancé.
#
# Entrée : aucun routeur Traefik ici. Le relais du job `builder` (namespace default) résout les services ci-dessous par la
# Task API et relaie `p-<projet>` vers l'aperçu, `a-<projet>` vers le démon (apps/relais). Les noms sont un contrat :
#   builder-projet-<projet>          démon   (port `demon`, 8080)
#   builder-projet-<projet>-apercu   aperçu  (port `apercu`, 3000)
#
# Aucune adresse interne ici : les contraintes passent par les attributs `meta` des nœuds, posés par l'infra.

variable "image_repo" {
  type        = string
  description = "Dépôt d'image de l'atelier (construit par la CI, jamais à la main)."
  default     = "ghcr.io/christ-roy/veridian-builder-atelier"
}

variable "image_tag" {
  type        = string
  description = "Tag de l'image atelier (sha court injecté par Builder au dispatch, ou tag figé en prod)."
  default     = "latest"
}

job "builder-projet" {
  namespace   = "builder"
  datacenters = ["veridian-eu"]
  type        = "batch"
  # Priorité 40 (reco infra, 30/11) : préempte les batches de priorité <= 30 (odh, sec-scan, bench, lourd), jamais
  # les sauvegardes (50), la transcription (50) ni la prod (80+). Un dispatch sans place reste en file.
  priority    = 40

  meta {
    veridian_domaine = "saas"
  }

  parameterized {
    payload       = "required"
    meta_required = ["projet"]
  }

  group "atelier" {
    count = 1

    # Placement par la capacité réelle : un nœud qui annonce le runtime gVisor (runsc) côté driver Docker. Aucune contrainte
    # de nom de nœud ; le réseau cni/builder n'existe que sur le nœud des ateliers, que Nomad choisit seul.
    constraint {
      attribute = "${attr.driver.docker.runtimes}"
      operator  = "set_contains"
      value     = "runsc"
    }

    # Un démon qui s'arrête (inactivité ou erreur) ne doit pas revenir tout seul : le projet le relance à la demande.
    restart {
      attempts = 0
      mode     = "fail"
    }

    reschedule {
      attempts  = 0
      unlimited = false
    }

    # Réseau CNI dédié « builder » (nomad-veridian : nodes/builder/), ports joignables depuis les nœuds de l'app Builder
    # seulement (pare-feu de l'infra). Ports sur l'interface tailscale de l'hôte, pour que le relais les atteigne.
    network {
      mode = "cni/builder"

      port "demon" {
        to           = 8080
        host_network = "tailscale"
      }

      port "apercu" {
        to           = 3000
        host_network = "tailscale"
      }
    }

    # Le démon, par WebSocket et HTTP, sous a-<projet>. Il vérifie chaque requête par un jeton signé pour ce projet.
    service {
      name     = "builder-projet-${NOMAD_META_projet}"
      provider = "nomad"
      port     = "demon"
      check {
        type     = "http"
        path     = "/health"
        interval = "15s"
        timeout  = "5s"
      }
    }

    # L'aperçu Next.js (port 3000), démarré par la session via la tâche `dev` du démon. Pas de contrôle de santé :
    # il n'existe qu'une fois la tâche lancée ; le relais renvoie 502 tant qu'il ne répond pas.
    service {
      name     = "builder-projet-${NOMAD_META_projet}-apercu"
      provider = "nomad"
      port     = "apercu"
    }

    # Dossier du projet, en root, AVANT l'atelier : crée /opt/builder-ateliers/<projet> en 0700 pour uid 10001.
    # Ne monte que le parent /projets, sans réseau, sans le code du projet ; capacités CHOWN/FOWNER/DAC_OVERRIDE seules.
    # Identifiant validé par motif (36 caractères hex et tirets) avant tout mkdir. Même schéma que hub-atelier-dossier.
    task "builder-projet-dossier" {
      driver = "docker"
      user   = "root"

      lifecycle {
        hook    = "prestart"
        sidecar = false
      }

      config {
        image        = "busybox:1.36.1@sha256:73aaf090f3d85aa34ee199857f03fa3a95c8ede2ffd4cc2cdb5b94e566b11662"
        command      = "sh"
        args         = ["-c", "p=\"$NOMAD_META_projet\"; echo \"$p\" | grep -Eqx '[0-9a-f-]{36}' || { echo \"projet invalide : $p\"; exit 1; }; mkdir -p \"/projets/$p\" && chown 10001:10001 \"/projets/$p\" && chmod 0700 \"/projets/$p\" && echo \"dossier pret : $p\""]
        volumes      = ["/opt/builder-ateliers:/projets"]
        network_mode = "none"
        cap_drop     = ["ALL"]
        cap_add      = ["CHOWN", "FOWNER", "DAC_OVERRIDE"]
        security_opt = ["no-new-privileges:true"]
        labels = {
          "site.veridian.job"   = "${NOMAD_JOB_NAME}"
          "site.veridian.group" = "${NOMAD_GROUP_NAME}"
          "site.veridian.task"  = "${NOMAD_TASK_NAME}"
          "site.veridian.node"  = "${node.unique.name}"
          "site.veridian.tier"  = "saas-prod"
          "site.veridian.app"   = "builder"
        }
      }

      resources {
        cpu    = 10
        memory = 16
      }
    }

    task "builder-projet-atelier" {
      driver = "docker"
      # Utilisateur non root de l'image (uid 10001), rendu explicite.
      user = "10001:10001"

      # Clé du projet reçue en payload (fichier local/atelier-cle), jamais dans l'image ni dans la définition.
      dispatch_payload {
        file = "atelier-cle"
      }

      config {
        image           = "${var.image_repo}:${var.image_tag}"
        # Pas de command ni args : l'ENTRYPOINT de l'image (node, démon) s'exécute tel quel ; la clé est lue dans le fichier.
        ports          = ["demon", "apercu"]
        # Projet = un volume persistant ; le chemin hôte est préparé par l'infra (propriétaire uid 10001).
        volumes         = ["/opt/builder-ateliers/${NOMAD_META_projet}:/workspace"]
        readonly_rootfs = true
        cap_drop        = ["ALL"]
        security_opt    = ["no-new-privileges:true"]
        # Plafond de processus (terminaux, tâche dev, git) : un projet ne peut pas faire tomber le nœud par fork.
        pids_limit = 512
        # Runtime isolé gVisor (runsc), exigé par la contrainte de capacité runsc ci-dessus : un nœud sans runsc n'accueille
        # jamais un atelier.
        runtime = "runsc"
        # Sous manque de mémoire sur tout le nœud, l'atelier part en premier, jamais un voisin (ClickHouse, jobs de calcul) :
        # gVisor laisse le bac à sable à 0 et l'application à -998 ; à 1000, le noyau tue la sentry, donc l'atelier entier.
        # Mesure et épreuve de l'infra le 30/11 sur rise (score 1 333, au-dessus de tout le reste). Réservation gardée à
        # 768 Mo : ≈ 750 Mo réels au repos, pic 1 141 Mo (installation et première compilation), plafond 1 536.
        oom_score_adj = 1000
        labels = {
          "site.veridian.job"   = "${NOMAD_JOB_NAME}"
          "site.veridian.group" = "${NOMAD_GROUP_NAME}"
          "site.veridian.task"  = "${NOMAD_TASK_NAME}"
          "site.veridian.node"  = "${node.unique.name}"
          "site.veridian.tier"  = "saas-prod"
          "site.veridian.app"   = "builder"
        }
        mount {
          type   = "tmpfs"
          target = "/tmp"
          readonly = false
          tmpfs_options {
            size = 268435456
            mode = 1023
          }
        }
      }

      env {
        NODE_ENV           = "production"
        ATELIER_PROJECT_ID = "${NOMAD_META_projet}"
        ATELIER_ROOT       = "/workspace"
        ATELIER_TEMPLATE   = "/opt/atelier/template"
        ATELIER_PORT       = "8080"
        ATELIER_IDLE_MIN   = "15"
        ATELIER_KEY_FILE   = "/local/atelier-cle"
        # Tâche dev (Next.js, port 3000) lancée au démarrage : l'éditeur n'appelle pas `dev` tout seul, sinon l'aperçu
        # reste en 502 (« Bad gateway ») : prouvé le 30/11 sur le troisième dispatch.
        ATELIER_AUTOSTART  = "1"
      }

      resources {
        cpu        = 500
        memory     = 768
        memory_max = 1536
      }

      shutdown_delay = "5s"
      kill_timeout   = "20s"
    }
  }
}
