module "migration" {
  source = "../modules/container-app-job"
  count  = var.stage == "migration" ? 1 : 0

  deployment     = var.deployment
  backend_digest = var.backend_digest
  command        = ["npm", "run", "db:provision"]
}

output "job_name" {
  value = one(module.migration[*].name)
}
