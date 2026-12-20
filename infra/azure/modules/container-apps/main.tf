locals {
  target  = var.deployment
  auth    = local.target.felix_auth
  backend = "${local.target.registry}/backend@${var.backend_digest}"
  api_environment = merge(
    local.auth ? { ORIGIN = local.target.origin, DEPLOYMENT = local.target.environment } : { APP_ORIGIN = local.target.origin },
    local.target.felix_idp_issuer == null ? {} : {
      FELIX_IDP_ISSUER    = local.target.felix_idp_issuer
      FELIX_IDP_CLIENT_ID = var.felix_idp_client_id
    }
  )
  auth_secrets = merge(
    {
      DATABASE_URL       = "database-url"
      BETTER_AUTH_SECRET = "session-secret"
      ADMIN_PASSWORD     = "admin-password"
    },
    local.target.environment == "production" ? {
      SMTP_HOST     = "smtp-host"
      SMTP_USER     = "smtp-user"
      SMTP_PASSWORD = "smtp-password"
      SMTP_FROM     = "smtp-from"
    } : {}
  )
  api_secrets = local.auth ? local.auth_secrets : merge(
    { DATABASE_URL = "database-url" },
    local.target.felix_idp_issuer != null ? {} : {
      IDP_ISSUER        = "idp-issuer"
      IDP_CLIENT_ID     = "idp-client-id"
      IDP_CLIENT_SECRET = "idp-client-secret"
      SESSION_SECRET    = "session-secret"
    }
  )
}

resource "azurerm_container_app" "api" {
  name                         = local.target.name
  resource_group_name          = local.target.group
  container_app_environment_id = local.target.environment_id
  revision_mode                = "Single"
  tags                         = local.target.tags

  lifecycle {
    precondition {
      condition     = local.target.felix_idp_issuer == null || can(regex("^[A-Za-z0-9_-]{8,128}$", var.felix_idp_client_id))
      error_message = "Provide the public client ID issued in this environment's Felix Auth console."
    }
    precondition {
      condition     = local.auth ? (!local.target.worker_enabled && var.web_digest == null) : var.web_digest != null
      error_message = "Felix Auth runs without web or worker containers. Applications require a web digest."
    }
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [local.target.identities.api]
  }

  registry {
    server   = local.target.registry
    identity = local.target.identities.api
  }

  dynamic "secret" {
    for_each = local.api_secrets
    content {
      name                = secret.value
      key_vault_secret_id = "${local.target.vault_uri}secrets/${secret.value}"
      identity            = local.target.identities.api
    }
  }

  ingress {
    external_enabled           = true
    allow_insecure_connections = false
    target_port                = 8080
    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  template {
    min_replicas = local.target.environment == "production" ? 1 : 0
    max_replicas = 3

    dynamic "container" {
      for_each = local.auth || var.web_digest == null ? [] : [var.web_digest]
      content {
        name   = "web"
        image  = "${local.target.registry}/web@${container.value}"
        cpu    = 0.25
        memory = "0.5Gi"
        readiness_probe {
          transport               = "HTTP"
          port                    = 8080
          path                    = local.target.felix_idp_issuer == null ? "/auth/me" : "/auth/health"
          interval_seconds        = 5
          failure_count_threshold = 12
        }
      }
    }

    container {
      name   = "api"
      image  = local.backend
      cpu    = 0.75
      memory = "1.5Gi"
      dynamic "readiness_probe" {
        for_each = local.auth ? [1] : []
        content {
          transport               = "HTTP"
          port                    = 8080
          path                    = "/health"
          interval_seconds        = 5
          failure_count_threshold = 12
        }
      }
      dynamic "env" {
        for_each = local.api_environment
        content {
          name  = env.key
          value = env.value
        }
      }
      dynamic "env" {
        for_each = local.api_secrets
        content {
          name        = env.key
          secret_name = env.value
        }
      }
    }
  }
}

resource "azurerm_container_app" "worker" {
  count                        = local.target.worker_enabled ? 1 : 0
  name                         = "${local.target.name}-worker"
  resource_group_name          = local.target.group
  container_app_environment_id = local.target.environment_id
  revision_mode                = "Single"
  tags                         = local.target.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [local.target.identities.worker]
  }

  registry {
    server   = local.target.registry
    identity = local.target.identities.worker
  }

  secret {
    name                = "database-url"
    key_vault_secret_id = "${local.target.vault_uri}secrets/database-url"
    identity            = local.target.identities.worker
  }

  template {
    min_replicas = 1
    max_replicas = 1
    volume {
      name          = "output"
      storage_name  = local.target.storage_name
      storage_type  = "AzureFile"
      mount_options = "uid=1000,gid=1000,file_mode=0600,dir_mode=0700"
    }
    container {
      name    = "worker"
      image   = local.backend
      command = ["node", "node_modules/.bin/felix", "worker"]
      cpu     = 0.5
      memory  = "1Gi"
      env {
        name        = "DATABASE_URL"
        secret_name = "database-url"
      }
      volume_mounts {
        name = "output"
        path = var.worker_output_path
      }
    }
  }
}
