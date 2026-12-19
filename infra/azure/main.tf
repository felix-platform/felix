data "azurerm_client_config" "current" {}

resource "random_id" "suffix" {
  byte_length = 4
}

locals {
  production    = var.environment == "production"
  prefix        = "${var.name}-${var.environment}"
  unique        = "${var.name}${local.production ? "p" : "s"}${random_id.suffix.hex}"
  tags          = merge(var.tags, { application = var.name, environment = var.environment })
  principal_ids = { for key, identity in azurerm_user_assigned_identity.app : key => identity.principal_id }
}

resource "azurerm_resource_group" "app" {
  name     = "rg-${local.prefix}"
  location = var.location
  tags     = local.tags
}

module "network" {
  source = "./modules/network"

  resource_group = azurerm_resource_group.app
  name           = "vnet-${local.prefix}"
  vnet_cidr      = var.vnet_cidr
}

module "monitoring" {
  source = "./modules/monitoring"

  resource_group = azurerm_resource_group.app
  name           = "logs-${local.prefix}"
}

resource "azurerm_container_app_environment" "app" {
  name                       = "cae-${local.prefix}"
  resource_group_name        = azurerm_resource_group.app.name
  location                   = var.location
  infrastructure_subnet_id   = module.network.apps_subnet_id
  log_analytics_workspace_id = module.monitoring.workspace_id
  workload_profile {
    name                  = "Consumption"
    workload_profile_type = "Consumption"
  }
  tags = local.tags
}

resource "azurerm_user_assigned_identity" "app" {
  for_each            = toset(concat(["api", "migrate"], var.worker_enabled ? ["worker"] : []))
  name                = "${local.prefix}-${each.key}"
  resource_group_name = azurerm_resource_group.app.name
  location            = var.location
  tags                = local.tags
}

module "container_registry" {
  source = "./modules/container-registry"

  resource_group     = azurerm_resource_group.app
  name               = "acr${local.unique}"
  pull_principal_ids = local.principal_ids
}

module "postgresql" {
  source = "./modules/postgresql"

  resource_group        = azurerm_resource_group.app
  name                  = "pg-${local.prefix}-${random_id.suffix.hex}"
  database_name         = var.name
  vm_size               = var.postgres_vm_size
  disk_size_gb          = var.postgres_disk_size_gb
  backup_retention_days = local.production ? 35 : 7
  virtual_network_id    = module.network.virtual_network_id
  subnet_id             = module.network.database_subnet_id
  apps_subnet_cidr      = module.network.apps_subnet_cidr
  private_dns_zone_name = "${local.prefix}.felix.internal"
}

module "key_vault" {
  source = "./modules/key-vault"

  resource_group = azurerm_resource_group.app
  names = {
    app     = "kv-a-${local.unique}"
    migrate = "kv-m-${local.unique}"
  }
  tenant_id                  = data.azurerm_client_config.current.tenant_id
  provisioner_id             = data.azurerm_client_config.current.object_id
  principal_ids              = local.principal_ids
  database_urls              = module.postgresql.database_urls
  database_ca                = module.postgresql.database_ca
  purge_protection_enabled   = local.production
  soft_delete_retention_days = local.production ? 90 : 7
}

module "storage" {
  source = "./modules/storage"
  count  = var.worker_enabled ? 1 : 0

  resource_group = azurerm_resource_group.app
  name           = "files${local.unique}"
  apps_subnet_id = module.network.apps_subnet_id
  environment_id = azurerm_container_app_environment.app.id
}
