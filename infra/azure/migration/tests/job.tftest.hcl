mock_provider "azurerm" {}

variables {
  backend_digest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  deployment = {
    name           = "crm-staging"
    environment    = "staging"
    subscription   = "00000000-1111-2222-3333-444444444444"
    group          = "rg-crm-staging"
    location       = "japaneast"
    environment_id = "/subscriptions/00000000-1111-2222-3333-444444444444/resourceGroups/rg-crm-staging/providers/Microsoft.App/managedEnvironments/cae-crm-staging"
    registry       = "felixexample.azurecr.io"
    vault_uri      = "https://kv-app-example.vault.azure.net/"
    migrator_uri   = "https://kv-mig-example.vault.azure.net/"
    origin         = "https://crm-staging.example.internal"
    storage_name   = "output"
    identities = {
      for id in ["api", "worker", "migrate"] : id => "/subscriptions/00000000-1111-2222-3333-444444444444/resourceGroups/rg-crm-staging/providers/Microsoft.ManagedIdentity/userAssignedIdentities/${id}"
    }
    tags = {}
  }
}

run "manual_migration" {
  command = plan
  assert {
    condition = (
      length(azurerm_container_app_job.migration.manual_trigger_config) == 1 &&
      azurerm_container_app_job.migration.replica_retry_limit == 0 &&
      azurerm_container_app_job.migration.template[0].container[0].image == "${var.deployment.registry}/backend@${var.backend_digest}" &&
      length(azurerm_container_app_job.migration.secret) == 2
    )
    error_message = "Only an explicit, single migration run may use both database credentials."
  }
}
