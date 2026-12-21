variable "felix_idp_client_id" {
  description = "Public client ID issued manually in this environment's Felix Auth console."
  type        = string
  default     = null
  validation {
    condition     = var.stage != "apps" || local.issuer == null || can(regex("^[A-Za-z0-9_-]{8,128}$", var.felix_idp_client_id))
    error_message = "Provide the public client ID issued in this environment's Felix Auth console."
  }
}

locals {
  issuer = try(var.deployment.felix_idp_issuer, null)
  api_environment = merge(
    { APP_ORIGIN = var.deployment.origin },
    local.issuer == null ? {} : {
      FELIX_IDP_ISSUER    = local.issuer
      FELIX_IDP_CLIENT_ID = var.felix_idp_client_id
    }
  )
}

module "apps" {
  source = "../modules/ecs-services"
  count  = var.stage == "apps" ? 1 : 0

  deployment         = var.deployment
  backend_digest     = var.backend_digest
  api_environment    = local.api_environment
  web_digest         = var.web_digest
  worker_command     = local.worker_command
  worker_output_path = var.worker_output_path
}

output "origin" {
  value = one(module.apps[*].origin)
}

output "services" {
  value = one(module.apps[*].services)
}
