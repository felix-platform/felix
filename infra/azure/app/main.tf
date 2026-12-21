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
  validation {
    condition     = can(regex("^sha256:[0-9a-f]{64}$", var.backend_digest))
    error_message = "Use an immutable image digest."
  }
}

variable "provision_services" {
  description = "Set false only while preparing the migration task or job for an empty environment."
  type        = bool
  nullable    = false
  default     = true
}
