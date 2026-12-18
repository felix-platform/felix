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
  web_digest = "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
}

run "release" {
  command = plan

  assert {
    condition = (
      azurerm_container_app.api.ingress[0].target_port == 8080 &&
      !azurerm_container_app.api.ingress[0].allow_insecure_connections &&
      azurerm_container_app.api.template[0].container[0].name == "web" &&
      azurerm_container_app.api.template[0].container[1].image == azurerm_container_app.worker[0].template[0].container[0].image &&
      alltrue([for s in azurerm_container_app.api.secret : startswith(s.key_vault_secret_id, var.deployment.vault_uri)])
    )
    error_message = "Only the same-origin proxy should expose HTTPS and the API must not use the migration vault."
  }

  assert {
    condition = (
      length(azurerm_container_app.worker[0].ingress) == 0 &&
      azurerm_container_app.worker[0].template[0].min_replicas == 1 &&
      azurerm_container_app.worker[0].template[0].max_replicas == 1 &&
      one(azurerm_container_app.worker[0].secret).name == "database-url" &&
      azurerm_container_app.worker[0].template[0].container[0].volume_mounts[0].path == "/app/apps/api/output"
    )
    error_message = "The worker must run without ingress or IdP secrets and persist its output."
  }
}

run "reject_tag" {
  command = plan
  variables { backend_digest = "latest" }
  expect_failures = [var.backend_digest]
}

run "optional_worker" {
  command = plan
  variables { worker_enabled = false }
  assert {
    condition     = length(azurerm_container_app.worker) == 0
    error_message = "A worker can be disabled for apps without DBOS tasks."
  }
}
