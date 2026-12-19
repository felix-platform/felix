terraform {
  required_version = ">= 1.11"
  backend "s3" {
    encrypt      = true
    use_lockfile = true
  }

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "6.73.0"
    }
  }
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

provider "aws" {
  region              = var.deployment.region
  allowed_account_ids = [var.deployment.account]
}

module "apps" {
  source = "../../../aws/modules/ecs-services"

  deployment     = var.deployment
  backend_digest = var.backend_digest
}

output "services" {
  value = module.apps.services
}

output "origin" {
  value = module.apps.origin
}
