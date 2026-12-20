terraform {
  required_version = ">= 1.11"
  backend "azurerm" {
    use_azuread_auth = true
  }
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "4.81.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "3.9.1"
    }
  }
}

variable "settings" {
  description = "Dedicated network and deployment target for one Felix Auth environment."
  type = object({
    enable_client_registration = optional(bool, false)
    name                       = optional(string, "auth")
    environment                = string
    subscription_id            = string
    location                   = optional(string, "japaneast")
    vnet_cidr                  = string
  })
}

provider "azurerm" {
  features {}
  subscription_id = var.settings.subscription_id
}

module "auth" {
  source = "../../azure"

  felix_auth  = true
  name        = var.settings.name
  environment = var.settings.environment
  location    = var.settings.location
  vnet_cidr   = var.settings.vnet_cidr
}

output "deployment" {
  value = merge(module.auth.deployment, { enable_client_registration = var.settings.enable_client_registration })
}

output "vault_name" {
  value = module.auth.vault_name
}
