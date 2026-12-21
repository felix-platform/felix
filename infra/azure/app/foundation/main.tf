module "foundation" {
  source = "../../modules/foundation"

  name           = var.name
  environment    = var.environment
  location       = var.location
  vnet_cidr      = var.vnet_cidr
  postgres_sku   = var.postgres_sku
  worker_enabled = var.worker_enabled
  tags           = var.tags
}

output "deployment" {
  value = merge(module.foundation.deployment, {
    felix_auth       = false
    felix_idp_issuer = var.felix_idp_issuer
  })
}

output "vault_name" {
  value = module.foundation.vault_name
}
