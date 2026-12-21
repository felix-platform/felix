locals {
  api_environment = {
    ORIGIN     = var.deployment.origin
    DEPLOYMENT = var.deployment.environment
  }
}

module "apps" {
  source     = "../modules/ecs-services"
  depends_on = [module.migration]

  deployment      = var.deployment
  backend_digest  = var.backend_digest
  api_environment = local.api_environment
}

output "origin" {
  value = module.apps.origin
}

output "services" {
  value = module.apps.services
}
