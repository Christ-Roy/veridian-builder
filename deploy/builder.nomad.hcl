# builder.nomad.hcl : déploiement PROD de Veridian Builder (builder.app.veridian.site).
#
# La CI injecte le tag d'image (`-var image_tag=<sha7>`), aucun défaut figé. Secrets et adresses : Nomad Variable
# `nomad/jobs/builder` (DATABASE_URL complète, OIDC, sessions, IA, atelier), jamais dans ce dépôt public.
# Migrations Drizzle : tâche prestart `migrer` (idempotente, verrou consultatif), avant l'app.

variable "image_tag" {
  type        = string
  description = "Tag de l'image Builder promue en prod (injecté par la CI, aucun défaut figé)."
}

variable "image_repo" {
  type        = string
  description = "Dépôt d'image GHCR de Builder."
  default     = "ghcr.io/christ-roy/veridian-builder"
}

job "builder" {
  datacenters = ["veridian-eu"]
  type        = "service"
  priority    = 80

  # veridian-contract:start
  # veridian.contract.version=1
  # veridian.managed_by=repo
  # veridian.environment=production
  # veridian.tier=saas-prod
  # veridian.criticality=C
  # veridian.owner=growth
  # veridian.objective=internal-99.0
  # veridian.rto_minutes=30
  # veridian.rpo_minutes=1440
  # veridian.state=stateless
  # veridian.mobility=portable
  # veridian.preemptible=false
  # veridian.staging_job=none
  # veridian.promotion_policy=main-direct
  # veridian-contract:end

  meta {
    veridian_domaine = "saas"
  }

  group "app" {
    count = 1

    constraint {
      attribute = "${meta.role}"
      operator  = "set_contains"
      value     = "app"
    }

    restart {
      attempts = 10
      interval = "10m"
      delay    = "5s"
      mode     = "delay"
    }

    update {
      max_parallel     = 1
      canary           = 1
      auto_promote     = true
      min_healthy_time = "15s"
      healthy_deadline = "5m"
      auto_revert      = true
    }

    network {
      mode = "bridge"
      port "http" {
        to           = 3000
        host_network = "tailscale"
      }
      # Relais d'entrée des ateliers (apps/relais) : p-<projet> et a-<projet> vers les ateliers du namespace builder.
      port "relais" {
        to           = 8080
        host_network = "tailscale"
      }
    }

    # Relais des ateliers : seul ce service est routé pour les aperçus et les démons (le provider Nomad de Traefik ne lit
    # que le namespace default, où vivent les ateliers builder-projet, eux, ne sont pas routés directement).
    service {
      name     = "builder-relais"
      provider = "nomad"
      port     = "relais"
      tags = [
        "traefik.enable=true",
        "traefik.http.routers.builderrelais.rule=HostRegexp(`^[pa]-[0-9a-f-]+[.]agence-veridian[.]fr$`)",
        "traefik.http.routers.builderrelais.entrypoints=websecure",
        "traefik.http.routers.builderrelais.tls=true",
        # Pas de certresolver : le certificat *.agence-veridian.fr (DNS-01, routeur témoin de l'infra) est choisi par SNI ;
        # un résolveur tenterait d'émettre un certificat par hôte, impossible depuis une HostRegexp.
        "traefik.http.routers.builderrelais.middlewares=builder-sans-cookies@file",
        "traefik.http.services.builderrelais.loadbalancer.healthcheck.path=/__sante",
        "traefik.http.services.builderrelais.loadbalancer.healthcheck.interval=5s",
        "traefik.http.services.builderrelais.loadbalancer.healthcheck.timeout=3s",
      ]
      check {
        type     = "http"
        path     = "/__sante"
        interval = "15s"
        timeout  = "5s"
      }
    }

    service {
      name     = "builder"
      provider = "nomad"
      port     = "http"
      tags = [
        "traefik.enable=true",
        "traefik.http.routers.builderprod.rule=Host(`builder.app.veridian.site`)",
        "traefik.http.routers.builderprod.entrypoints=websecure",
        "traefik.http.routers.builderprod.tls=true",
        "traefik.http.routers.builderprod.tls.certresolver=letsencrypt",
        "traefik.http.routers.builderprod.middlewares=retry-idempotent@file",
        # Sites publiés <slug>.agence-veridian.fr (servirSite, par l'hôte) : priorité 1, toute route plus précise du
        # domaine gagne (aperçus p-/a- du relais, routeur du certificat). Sans cookies, comme les aperçus.
        # 11/12 : route jamais posée, une publication « en_ligne » répondait le 404 brut de l'ingress.
        "traefik.http.routers.buildersites.rule=HostRegexp(`^[a-z0-9][a-z0-9-]*[.]agence-veridian[.]fr$`)",
        "traefik.http.routers.buildersites.priority=1",
        "traefik.http.routers.buildersites.entrypoints=websecure",
        "traefik.http.routers.buildersites.tls=true",
        "traefik.http.routers.buildersites.service=builderprod",
        "traefik.http.routers.buildersites.middlewares=builder-sans-cookies@file",
        "traefik.http.services.builderprod.loadbalancer.healthcheck.path=/api/health",
        "traefik.http.services.builderprod.loadbalancer.healthcheck.interval=5s",
        "traefik.http.services.builderprod.loadbalancer.healthcheck.timeout=3s",
      ]
      check {
        type     = "http"
        path     = "/api/health"
        interval = "15s"
        timeout  = "5s"
        check_restart {
          limit = 4
          grace = "90s"
        }
      }
    }

    # Relais des ateliers (apps/relais) : lit le catalogue du namespace builder par la Task API, ne démarre rien.
    # Nom de tâche fixé par la politique Nomad builder-relais-lecture (ne pas renommer).
    task "builder-relais" {
      driver       = "docker"
      user         = "nextjs"
      kill_timeout = "15s"

      identity {
        env  = true
        file = false
      }

      config {
        image           = "${var.image_repo}:${var.image_tag}"
        command         = "node"
        args            = ["--experimental-strip-types", "/opt/relais/src/main.mts"]
        ports           = ["relais"]
        security_opt    = ["no-new-privileges:true"]
        readonly_rootfs = true
        cap_drop        = ["ALL"]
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
          tmpfs_options { size = 16777216 }
        }
      }

      env {
        APERCU_DOMAINE   = "agence-veridian.fr"
        RELAIS_NAMESPACE = "builder"
        RELAIS_PORT      = "8080"
      }

      resources {
        cpu        = 100
        memory     = 96
        memory_max = 256
      }
    }

    # Migrations Drizzle avant l'app (idempotentes, verrou consultatif) : un échec bloque le démarrage, jamais une app sur un
    # schéma en retard.
    task "builder-migrer" {
      driver = "docker"
      user   = "nextjs"

      lifecycle {
        hook    = "prestart"
        sidecar = false
      }

      config {
        image           = "${var.image_repo}:${var.image_tag}"
        command         = "node"
        args            = ["/opt/migrer/migrer.mjs"]
        security_opt    = ["no-new-privileges:true"]
        readonly_rootfs = true
        cap_drop        = ["ALL"]
        labels = {
          "site.veridian.job"   = "${NOMAD_JOB_NAME}"
          "site.veridian.group" = "${NOMAD_GROUP_NAME}"
          "site.veridian.task"  = "${NOMAD_TASK_NAME}"
          "site.veridian.node"  = "${node.unique.name}"
          "site.veridian.tier"  = "saas-prod"
          "site.veridian.app"   = "builder"
        }
      }

      template {
        destination = "secrets/migrer.env"
        perms       = "600"
        env         = true
        data        = <<EOH
{{ with nomadVar "nomad/jobs/builder" }}
DATABASE_URL={{ .DATABASE_URL }}
{{ end }}
EOH
      }

      resources {
        cpu    = 100
        memory = 128
      }
    }

    task "builder" {
      driver         = "docker"
      user           = "nextjs"
      shutdown_delay = "10s"
      kill_timeout   = "30s"

      # Droit de dispatcher les ateliers des projets (job builder-projet) par la Task API de Nomad, sans jeton rangé.
      identity {
        env  = true
        file = false
      }

      config {
        image           = "${var.image_repo}:${var.image_tag}"
        ports           = ["http"]
        security_opt    = ["no-new-privileges:true"]
        readonly_rootfs = true
        cap_drop        = ["ALL"]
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
          tmpfs_options { size = 67108864 }
        }
        mount {
          type     = "tmpfs"
          target   = "/app/apps/web/client/.next/cache"
          readonly = false
          # mode 1777 (1023 en décimal) : sans lui le tmpfs appartient à root et Next (utilisateur nextjs) ne peut pas
          # y écrire le cache des images (EACCES mesuré en prod le 30/11).
          tmpfs_options {
            size = 134217728
            mode = 1023
          }
        }
      }

      template {
        destination = "secrets/app.env"
        perms       = "600"
        env         = true
        data        = <<EOH
NODE_ENV=production
HOSTNAME=0.0.0.0
PORT=3000
APP_URL=https://builder.app.veridian.site
VERIDIAN_HUB_URL=https://app.veridian.site
OIDC_ISSUER=https://app.veridian.site/oidc
OIDC_CLIENT_ID=builder-KtdmixWBuWpE
NEXT_PUBLIC_VERIDIAN_HUB_URL=https://app.veridian.site
# Relais IA du Hub : ouvert à veridian-builder par le Hub le 30/11 (authentification sondée en prod). « eteint » coupe
# tout appel au Hub ; le chat montre alors « Connecter Claude ».
IA_RELAIS=actif
# Domaines du contenu utilisateur, tranchés par Robert le 30/11 (jamais sous .veridian.site).
APERCU_DOMAINE=agence-veridian.fr
SITES_DOMAINE=agence-veridian.fr
# Atelier (bac à sable) allumé le 30/11 derrière la porte : comptes provisionne_max, ou adresses de
# ATELIER_COMPTES_AUTORISES (Variable nomad/jobs/builder/app/builder : le seul sous-chemin que l'identité de cette
# tâche lit sans politique ; nomad/jobs/builder/atelier rendait 403, garde scripts/gardes/variables-nomad.py). Aucun inconnu.
ATELIER_ACTIF=1
ATELIER_DEMON_URL_MODELE=https://a-{projet}.agence-veridian.fr
{{ with nomadVar "nomad/jobs/builder/app/builder" }}{{ range $k, $v := . }}{{ $k }}={{ $v }}
{{ end }}{{ end }}
{{ with nomadVar "nomad/jobs/builder" }}
{{ range $k, $v := . }}{{ if ne $k "PG_SAAS_PASSWORD" }}{{ $k }}={{ $v }}
{{ end }}{{ end }}
{{ end }}
EOH
      }

      resources {
        cpu        = 400
        memory     = 384
        memory_max = 1024
      }
    }
  }
}
