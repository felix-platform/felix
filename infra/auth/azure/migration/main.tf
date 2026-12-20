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
  }
}

provider "azurerm" {
  features {}
  resource_provider_registrations = "none"
}

variable "deployment" {
  type = any
  validation {
    condition     = try(var.deployment.felix_auth == true && var.deployment.worker_enabled == false, false)
    error_message = "Use the deployment output of a dedicated Felix Auth foundation."
  }
}

variable "backend_digest" {
  type = string
}

module "migration" {
  source = "../../../azure/modules/container-app-job"

  deployment     = var.deployment
  backend_digest = var.backend_digest
}

output "job_name" {
  value = module.migration.name
}
