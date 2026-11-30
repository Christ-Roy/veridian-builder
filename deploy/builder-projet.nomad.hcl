# builder-projet.nomad.hcl : atelier d'UN projet Veridian Builder (un démon + aperçu Next.js, dans un conteneur).
#
# Job paramétré, dispatché par l'application Builder (orchestrateur, apps/web/client/src/server/atelier) par la Task API
# de Nomad, avec l'identité de la tâche `builder` : aucun jeton rangé. Une instance par projet vivant.
#   - méta `projet` : identifiant du projet (validé côté Builder avant tout dispatch)
#   - payload : la clé dérivée du projet (HMAC de ATELIER_SECRET), jamais le secret maître
# Arrêt : le démon sort en 0 après une période d'inactivité (ATELIER_IDLE_MIN), le job batch se termine et n'est pas relancé.
#
# Aucune adresse interne ici : les contraintes passent par les attributs `meta` des nœuds, posés par l'infra.
# Le domaine de l'aperçu est public (agence-veridian.fr) et se surcharge par variable.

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

variable "apercu_domaine" {
  type        = string
  description = "Domaine public des aperçus : p-<projet>.<domaine> (aperçu) et a-<projet>.<domaine> (démon)."
  default     = "agence-veridian.fr"
}

job "builder-projet" {
  namespace   = "builder"
  datacenters = ["veridian-eu"]
  type        = "batch"
  priority    = 60

  meta {
    veridian_domaine = "saas"
  }

  parameterized {
    payload       = "required"
    meta_required = ["projet"]
  }

  group "atelier" {
    count = 1

    # Nœuds désignés par leur attribut `meta` (jamais par nom) : rôle atelier, runtime d'isolation annoncé.
    constraint {
      attribute = "${meta.role}"
      operator  = "set_contains"
      value     = "atelier"
    }

    constraint {
      attribute = "${meta.atelier_runtime}"
      operator  = "set_contains"
      value     = "runc"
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

    network {
      mode = "cni/builder"

      port "demon" {
        to = 8080
      }

      port "apercu" {
        to = 3000
      }
    }

    # Le démon, par WebSocket et HTTP, sous a-<projet>. Il vérifie chaque requête par un jeton signé pour ce projet.
    service {
      name     = "builder-demon-${NOMAD_META_projet}"
      provider = "nomad"
      port     = "demon"
      tags = [
        "traefik.enable=true",
        "traefik.http.routers.builder-demon-${NOMAD_META_projet}.rule=Host(`a-${NOMAD_META_projet}.${var.apercu_domaine}`)",
        "traefik.http.routers.builder-demon-${NOMAD_META_projet}.entrypoints=websecure",
        "traefik.http.routers.builder-demon-${NOMAD_META_projet}.tls=true",
        "traefik.http.routers.builder-demon-${NOMAD_META_projet}.middlewares=builder-sans-cookies@file",
      ]
      check {
        type     = "http"
        path     = "/health"
        interval = "15s"
        timeout  = "5s"
      }
    }

    # L'aperçu Next.js (port 3000), démarré par la session via la tâche `dev` du démon. Pas de contrôle de santé :
    # il n'existe qu'une fois la tâche lancée.
    service {
      name     = "builder-apercu-${NOMAD_META_projet}"
      provider = "nomad"
      port     = "apercu"
      tags = [
        "traefik.enable=true",
        "traefik.http.routers.builder-apercu-${NOMAD_META_projet}.rule=Host(`p-${NOMAD_META_projet}.${var.apercu_domaine}`)",
        "traefik.http.routers.builder-apercu-${NOMAD_META_projet}.entrypoints=websecure",
        "traefik.http.routers.builder-apercu-${NOMAD_META_projet}.tls=true",
        "traefik.http.routers.builder-apercu-${NOMAD_META_projet}.middlewares=builder-sans-cookies@file",
      ]
    }

    task "atelier" {
      driver = "docker"
      # Utilisateur non root de l'image (uid 10001), rendu explicite.
      user   = "10001:10001"

      # Clé du projet reçue en payload (fichier local/atelier-cle), jamais dans l'image ni dans la définition.
      dispatch_payload {
        file = "atelier-cle"
      }

      config {
        image           = "${var.image_repo}:${var.image_tag}"
        command         = "/bin/sh"
        args            = ["-c", "export ATELIER_KEY=\"$(cat /local/atelier-cle)\"; exec node --experimental-strip-types /opt/atelier/daemon/src/main.ts"]
        ports           = ["demon", "apercu"]
        # Projet = un volume persistant ; le chemin hôte est préparé par l'infra (propriétaire uid 10001).
        volumes         = ["/opt/builder-ateliers/${NOMAD_META_projet}:/workspace"]
        readonly_rootfs = true
        cap_drop        = ["ALL"]
        security_opt   = ["no-new-privileges:true"]
        # Plafond de processus (terminaux, tâche dev, git) : un projet ne peut pas faire tomber le nœud par fork.
        pids_limit      = 512
        # RUNTIME : runc pour l'instant. Le runtime isolé (runsc, gVisor) remplacera runc à la fenêtre annoncée par
        # l'infra (redémarrage du démon Docker du nœud) : seule cette ligne et la contrainte atelier_runtime changent.
        labels = {
          "site.veridian.job"   = "${NOMAD_JOB_NAME}"
          "site.veridian.group" = "${NOMAD_GROUP_NAME}"
          "site.veridian.task"  = "${NOMAD_TASK_NAME}"
          "site.veridian.node"  = "${node.unique.name}"
          "site.veridian.tier"  = "saas-prod"
          "site.veridian.app"   = "builder"
        }
        mount {
          type     = "tmpfs"
          target   = "/tmp"
          readonly = false
          tmpfs_options {
            size = 268435456
            mode = 1023
          }
        }
      }

      env {
        NODE_ENV             = "production"
        ATELIER_PROJECT_ID   = "${NOMAD_META_projet}"
        ATELIER_ROOT         = "/workspace"
        ATELIER_TEMPLATE     = "/opt/atelier/template"
        ATELIER_PORT         = "8080"
        ATELIER_IDLE_MIN     = "15"
      }

      resources {
        cpu        = 500
        memory     = 768
        memory_max = 1536
      }

      kill_timeout = "20s"
    }
  }
}
