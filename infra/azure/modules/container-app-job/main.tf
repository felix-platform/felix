locals {
  target   = var.deployment
  identity = local.target.identities.migrate
}

resource "azurerm_container_app_job" "migration" {
  name                         = "${local.target.name}-migrate"
  resource_group_name          = local.target.group
  location                     = local.target.location
  container_app_environment_id = local.target.environment_id
  replica_timeout_in_seconds   = 900
  replica_retry_limit          = 0
  tags                         = local.target.tags

  manual_trigger_config {
    parallelism              = 1
    replica_completion_count = 1
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [local.identity]
  }

  registry {
    server   = local.target.registry
    identity = local.identity
  }

  secret {
    name                = "migration-url"
    key_vault_secret_id = "${local.target.migrator_uri}secrets/database-url"
    identity            = local.identity
  }

  secret {
    name                = "runtime-url"
    key_vault_secret_id = "${local.target.vault_uri}secrets/database-url"
    identity            = local.identity
  }

  secret {
    name                = "database-ca"
    key_vault_secret_id = "${local.target.migrator_uri}secrets/database-ca"
    identity            = local.identity
  }

  template {
    volume {
      name         = "secrets"
      storage_type = "Secret"
    }
    container {
      name    = "migration"
      image   = "${local.target.registry}/backend@${var.backend_digest}"
      command = var.command
      cpu     = 0.5
      memory  = "1Gi"
      volume_mounts {
        name = "secrets"
        path = "/run/felix"
      }
      env {
        name        = "DATABASE_URL"
        secret_name = "migration-url"
      }
      env {
        name        = "RUNTIME_DATABASE_URL"
        secret_name = "runtime-url"
      }
    }
  }
}
