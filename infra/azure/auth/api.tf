locals {
  api_environment = {
    ORIGIN     = var.deployment.origin
    DEPLOYMENT = var.deployment.environment
  }
  api_secrets = merge(
    {
      DATABASE_URL       = "database-url"
      BETTER_AUTH_SECRET = "session-secret"
      ADMIN_PASSWORD     = "admin-password"
    },
    var.deployment.environment == "production" ? {
      SMTP_HOST     = "smtp-host"
      SMTP_USER     = "smtp-user"
      SMTP_PASSWORD = "smtp-password"
      SMTP_FROM     = "smtp-from"
    } : {}
  )
}

locals {
  target  = var.deployment
  backend = "${local.target.registry}/backend@${var.backend_digest}"
}

resource "azurerm_container_app" "api" {
  depends_on = [terraform_data.run_migration]

  name                         = local.target.name
  resource_group_name          = local.target.group
  container_app_environment_id = local.target.environment_id
  revision_mode                = "Single"
  tags                         = local.target.tags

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

    container {
      name   = "api"
      image  = local.backend
      cpu    = 0.75
      memory = "1.5Gi"
      readiness_probe {
        transport               = "HTTP"
        port                    = 8080
        path                    = "/health"
        interval_seconds        = 5
        failure_count_threshold = 12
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

output "origin" {
  value = "https://${azurerm_container_app.api.ingress[0].fqdn}"
}

moved {
  from = module.apps.azurerm_container_app.api
  to   = azurerm_container_app.api
}
