terraform {
  required_version = ">= 1.11"
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = ">= 4.81, < 5"
    }
  }
}

variable "deployment" {
  type = any
  validation {
    condition     = !try(var.deployment.felix_auth, false)
    error_message = "Use the deployment output of an application foundation."
  }
}

variable "backend_digest" {
  type = string
}
