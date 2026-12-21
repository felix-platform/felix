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

variable "stage" {
  description = "Use a separate Terraform state for each release stage."
  type        = string
  nullable    = false
  validation {
    condition     = contains(["migration", "apps"], var.stage)
    error_message = "Choose migration or apps."
  }
}
