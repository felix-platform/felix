module "foundation" {
  source = "../../modules/foundation"

  name                    = var.name
  environment             = var.environment
  vpc_cidr                = var.vpc_cidr
  hostname                = var.hostname
  hosted_zone_id          = var.hosted_zone_id
  postgres_instance_class = var.postgres_instance_class
  worker_enabled          = var.worker_enabled
  tags                    = var.tags

  web_enabled         = true
  health_path         = var.felix_idp_issuer == null ? "/auth/me" : "/auth/health"
  manual_secret_names = var.felix_idp_issuer == null ? ["IDP_ISSUER", "IDP_CLIENT_ID", "IDP_CLIENT_SECRET"] : []
  session_secret_name = var.felix_idp_issuer == null ? "SESSION_SECRET" : null
  github = var.github == null ? null : merge(var.github, {
    environment = "aws-${var.environment}"
  })
}

output "deployment" {
  value = merge(module.foundation.deployment, {
    felix_auth       = false
    felix_idp_issuer = var.felix_idp_issuer
  })
}

output "vpc_id" {
  value = module.foundation.vpc_id
}

output "idp_secrets" {
  value = module.foundation.manual_secrets
}

output "deploy_role_arn" {
  value = module.foundation.deploy_role_arn
}
