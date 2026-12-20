output "deployment" {
  description = "Only resource identifiers and public settings for the release workflow."
  value = {
    name             = local.name
    account          = data.aws_caller_identity.current.account_id
    region           = data.aws_region.current.region
    environment      = var.environment
    origin           = "https://${var.hostname}"
    registry         = module.container_registry.registry
    cluster          = module.ecs.cluster
    tasks            = module.ecs.tasks
    subnets          = module.network.app_subnet_ids
    target_group     = module.ingress.target_group
    felix_auth       = var.felix_auth
    felix_idp_issuer = var.felix_idp_issuer
    worker_enabled   = local.worker_enabled
    storage          = one(module.storage[*].mount)
    tags             = local.tags
  }
}

output "vpc_id" {
  value = module.network.vpc_id
}

output "idp_secrets" {
  value = module.secrets.idp_secrets
}

output "smtp_secrets" {
  value = module.secrets.smtp_secrets
}
