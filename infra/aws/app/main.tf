terraform {
  required_version = ">= 1.11"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 6.73, < 7"
    }
  }
}

variable "deployment" {
  type = any
  validation {
    condition     = !try(var.deployment.felix_auth, false)
    error_message = "Use the deployment output of an application foundation."
  }
  validation {
    condition = (
      try(var.deployment.felix_idp_issuer, null) == null ||
      try(toset(keys(var.deployment.tasks.api.secrets)) == toset(["DATABASE_URL"]), false)
    )
    error_message = "A managed application API only needs DATABASE_URL. Refresh the AWS deployment output."
  }
}

variable "backend_digest" {
  type = string
}

variable "provision_services" {
  description = "Set false only while preparing the migration task or job for an empty environment."
  type        = bool
  nullable    = false
  default     = true
}
