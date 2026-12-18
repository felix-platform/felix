mock_provider "azurerm" {
  mock_data "azurerm_client_config" {
    defaults = {
      tenant_id       = "00000000-1111-2222-3333-444444444444"
      object_id       = "11111111-2222-3333-4444-555555555555"
      subscription_id = "22222222-3333-4444-5555-666666666666"
    }
  }
}
mock_provider "random" {}

variables {
  name        = "crm"
  environment = "staging"
  vnet_cidr   = "10.40.0.0/16"
}

run "staging" {
  command = plan

  assert {
    condition = (
      azurerm_resource_group.app.name == "rg-crm-staging" &&
      !azurerm_postgresql_flexible_server.app.public_network_access_enabled &&
      azurerm_postgresql_flexible_server.app.version == "17" &&
      azurerm_postgresql_flexible_server.app.backup_retention_days == 7 &&
      azurerm_subnet.apps.address_prefixes[0] != azurerm_subnet.postgres.address_prefixes[0]
    )
    error_message = "The staging server must be private and isolated."
  }

  assert {
    condition = (
      !azurerm_container_registry.app.admin_enabled &&
      length(azurerm_role_assignment.pull) == 3 &&
      !contains(keys(azurerm_role_assignment.vault), "worker") &&
      contains(keys(azurerm_role_assignment.database), "worker") &&
      azurerm_key_vault.secrets["app"].rbac_authorization_enabled
    )
    error_message = "Managed identities must pull from ACR and limit the worker to the database secret."
  }
}

run "production" {
  command = plan
  variables {
    environment  = "production"
    vnet_cidr    = "10.41.0.0/16"
    postgres_sku = "GP_Standard_D2s_v3"
  }
  assert {
    condition = (
      azurerm_resource_group.app.name == "rg-crm-production" &&
      azurerm_key_vault.secrets["migrate"].purge_protection_enabled &&
      azurerm_postgresql_flexible_server.app.backup_retention_days == 35 &&
      !azurerm_postgresql_flexible_server.app.public_network_access_enabled
    )
    error_message = "Production must keep independent resources and backups."
  }
}

run "reject_unknown_environment" {
  command = plan
  variables { environment = "prod" }
  expect_failures = [var.environment]
}
