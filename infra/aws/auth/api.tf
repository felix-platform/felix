locals {
  api_environment = {
    ORIGIN     = var.deployment.origin
    DEPLOYMENT = var.deployment.environment
  }
}

module "apps" {
  source = "../modules/ecs-services"
  count  = var.stage == "apps" ? 1 : 0

  deployment      = var.deployment
  backend_digest  = var.backend_digest
  api_environment = local.api_environment
}

output "origin" {
  value = one(module.apps[*].origin)
}

output "services" {
  value = one(module.apps[*].services)
}
