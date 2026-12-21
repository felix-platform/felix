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
    name           = optional(string, "auth")
    environment    = string
    account_id     = string
    region         = optional(string, "ap-northeast-1")
    vpc_cidr       = string
    hostname       = string
    hosted_zone_id = string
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
  source = "../../modules/foundation"

  worker_enabled = false
  name           = var.settings.name
  environment    = var.settings.environment
  vpc_cidr       = var.settings.vpc_cidr
  hostname       = var.settings.hostname
  hosted_zone_id = var.settings.hosted_zone_id

  web_enabled         = false
  health_path         = "/health"
  manual_secret_names = var.settings.environment == "production" ? ["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM"] : []
  session_secret_name = "BETTER_AUTH_SECRET"
  admin_secret_name   = "ADMIN_PASSWORD"
  github = var.settings.github == null ? null : merge(var.settings.github, {
    environment         = "auth-aws-${var.settings.environment}"
    read_staging_images = var.settings.environment == "production"
  })
}

output "deployment" {
  value = merge(module.auth.deployment, {
    felix_auth       = true
    felix_idp_issuer = null
  })
}

output "deploy_role_arn" {
  value = module.auth.deploy_role_arn
}

output "smtp_secrets" {
  value = module.auth.manual_secrets
}

resource "aws_vpc_security_group_egress_rule" "auth_smtp" {
  count             = var.settings.environment == "production" ? 1 : 0
  security_group_id = module.auth.deployment.tasks.api.security_group
  ip_protocol       = "tcp"
  from_port         = 465
  to_port           = 465
  cidr_ipv4         = "0.0.0.0/0"
}

moved {
  from = module.auth.aws_vpc_security_group_egress_rule.auth_smtp
  to   = aws_vpc_security_group_egress_rule.auth_smtp
}
