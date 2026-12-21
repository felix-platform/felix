variable "felix_idp_client_id" {
  description = "Public client ID issued manually in this environment's Felix Auth console."
  type        = string
  default     = null
  validation {
    condition     = local.issuer == null || can(regex("^[A-Za-z0-9_-]{8,128}$", var.felix_idp_client_id))
    error_message = "Provide the public client ID issued in this environment's Felix Auth console."
  }
}

locals {
  issuer = try(var.deployment.felix_idp_issuer, null)
  api_environment = merge(
    { APP_ORIGIN = var.deployment.origin },
    local.issuer == null ? {} : {
      FELIX_IDP_ISSUER    = local.issuer
      FELIX_IDP_CLIENT_ID = var.felix_idp_client_id
    }
  )
  api_secrets = merge(
    { DATABASE_URL = "database-url" },
    local.issuer != null ? {} : {
      IDP_ISSUER        = "idp-issuer"
      IDP_CLIENT_ID     = "idp-client-id"
      IDP_CLIENT_SECRET = "idp-client-secret"
      SESSION_SECRET    = "session-secret"
    }
  )
  target  = var.deployment
  backend = "${local.target.registry}/backend@${var.backend_digest}"
}

moved {
  from = azurerm_container_app.api
  to   = azurerm_container_app.api[0]
}

resource "azurerm_container_app" "api" {
  count                        = var.provision_services ? 1 : 0
  name                         = local.target.name
  resource_group_name          = local.target.group
  container_app_environment_id = local.target.environment_id
  revision_mode                = "Single"
  tags                         = local.target.tags

  # The release workflow updates both containers in a single revision.
  lifecycle {
    ignore_changes = [
      template[0].container[0].image,
      template[0].container[1].image,
    ]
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

    container {
      name   = "web"
      image  = "${local.target.registry}/web@${var.web_digest}"
      cpu    = 0.25
      memory = "0.5Gi"
      readiness_probe {
        transport               = "HTTP"
        port                    = 8080
        path                    = local.health_path
        interval_seconds        = 5
        failure_count_threshold = 12
      }
    }

    container {
      name   = "api"
      image  = local.backend
      cpu    = 0.75
      memory = "1.5Gi"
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
  value = var.provision_services ? "https://${azurerm_container_app.api[0].ingress[0].fqdn}" : null
}
