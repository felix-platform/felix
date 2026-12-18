data "azurerm_client_config" "current" {}

resource "random_id" "suffix" {
  byte_length = 4
}

locals {
  production = var.environment == "production"
  prefix     = "${var.name}-${var.environment}"
  unique     = "${var.name}${local.production ? "p" : "s"}${random_id.suffix.hex}"
  tags       = merge(var.tags, { application = var.name, environment = var.environment })
}

resource "azurerm_resource_group" "app" {
  name     = "rg-${local.prefix}"
  location = var.location
  tags     = local.tags
}

resource "azurerm_container_registry" "app" {
  name                 = "acr${local.unique}"
  location             = var.location
  resource_group_name  = azurerm_resource_group.app.name
  sku                  = "Basic"
  admin_enabled        = false
  role_assignment_mode = "LegacyRegistryPermissions"
  tags                 = local.tags
}

resource "azurerm_log_analytics_workspace" "app" {
  name                = "logs-${local.prefix}"
  location            = var.location
  resource_group_name = azurerm_resource_group.app.name
  sku                 = "PerGB2018"
  retention_in_days   = 30
  tags                = local.tags
}

resource "azurerm_container_app_environment" "app" {
  name                       = "cae-${local.prefix}"
  resource_group_name        = azurerm_resource_group.app.name
  location                   = var.location
  infrastructure_subnet_id   = azurerm_subnet.apps.id
  log_analytics_workspace_id = azurerm_log_analytics_workspace.app.id
  workload_profile {
    name                  = "Consumption"
    workload_profile_type = "Consumption"
  }
  tags = local.tags
}

resource "azurerm_user_assigned_identity" "app" {
  for_each            = toset(["api", "worker", "migrate"])
  name                = "${local.prefix}-${each.key}"
  resource_group_name = azurerm_resource_group.app.name
  location            = var.location
  tags                = local.tags
}

resource "azurerm_role_assignment" "pull" {
  for_each             = azurerm_user_assigned_identity.app
  scope                = azurerm_container_registry.app.id
  role_definition_name = "AcrPull"
  principal_id         = each.value.principal_id
  principal_type       = "ServicePrincipal"
}
