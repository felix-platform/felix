terraform {
  required_version = ">= 1.11"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 6.73, < 7"
    }
  }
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

variable "deployment" {
  type = any
  validation {
    condition     = !try(var.deployment.felix_auth, false)
    error_message = "Use the deployment output of an application foundation."
  }
  validation {
    condition = (
      var.stage != "apps" ||
      try(var.deployment.felix_idp_issuer, null) == null ||
      try(toset(keys(var.deployment.tasks.api.secrets)) == toset(["DATABASE_URL"]), false)
    )
    error_message = "A managed application API only needs DATABASE_URL. Refresh the AWS deployment output."
  }
}

variable "backend_digest" {
  type = string
}
