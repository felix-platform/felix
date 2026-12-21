variable "worker_output_path" {
  type    = string
  default = "/app/apps/api/output"
}

locals {
  worker_command = ["node", "node_modules/.bin/felix", "worker"]
}

resource "azurerm_container_app" "worker" {
  count                        = var.provision_services && local.target.worker_enabled ? 1 : 0
  name                         = "${local.target.name}-worker"
  resource_group_name          = local.target.group
  container_app_environment_id = local.target.environment_id
  revision_mode                = "Single"
  tags                         = local.target.tags

  lifecycle {
    ignore_changes = [template[0].container[0].image]
  }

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
      command = local.worker_command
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
