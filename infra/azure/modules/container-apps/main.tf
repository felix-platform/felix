locals {
  target  = var.deployment
  backend = "${local.target.registry}/backend@${var.backend_digest}"
}

resource "azurerm_container_app" "api" {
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
    for_each = var.api_secrets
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
      for_each = var.web_digest == null ? [] : [var.web_digest]
      content {
        name   = "web"
        image  = "${local.target.registry}/web@${container.value}"
        cpu    = 0.25
        memory = "0.5Gi"
        readiness_probe {
          transport               = "HTTP"
          port                    = 8080
          path                    = var.health_path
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
        for_each = var.web_digest == null ? [1] : []
        content {
          transport               = "HTTP"
          port                    = 8080
          path                    = var.health_path
          interval_seconds        = 5
          failure_count_threshold = 12
        }
      }
      dynamic "env" {
        for_each = var.api_environment
        content {
          name  = env.key
          value = env.value
        }
      }
      dynamic "env" {
        for_each = var.api_secrets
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
      command = var.worker_command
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
