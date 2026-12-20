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
    random = {
      source  = "hashicorp/random"
      version = "3.9.1"
    }
  }
}

variable "settings" {
  description = "Dedicated network, DNS and deployment target for one Felix Auth environment."
  type = object({
    enable_client_registration = optional(bool, false)
    name                       = optional(string, "auth")
    environment                = string
    account_id                 = string
    region                     = optional(string, "ap-northeast-1")
    vpc_cidr                   = string
    hostname                   = string
    hosted_zone_id             = string
    github = optional(object({
      repository         = string
      release_bucket     = string
      staging_account_id = optional(string)
    }))
  })
}

provider "aws" {
  region              = var.settings.region
  allowed_account_ids = [var.settings.account_id]
}

module "auth" {
  source = "../../aws"

  felix_auth                 = true
  enable_client_registration = var.settings.enable_client_registration
  name                       = var.settings.name
  environment                = var.settings.environment
  vpc_cidr                   = var.settings.vpc_cidr
  hostname                   = var.settings.hostname
  hosted_zone_id             = var.settings.hosted_zone_id
  github                     = var.settings.github
}

output "deployment" {
  value = module.auth.deployment
}

output "deploy_role_arn" {
  value = module.auth.deploy_role_arn
}

output "smtp_secrets" {
  value = module.auth.smtp_secrets
}
