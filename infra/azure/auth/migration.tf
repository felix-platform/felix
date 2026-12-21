variable "release_id" {
  description = "A unique identifier for this release attempt, including retries."
  type        = string
  nullable    = false
  validation {
    condition     = length(trimspace(var.release_id)) > 0
    error_message = "Provide a release identifier."
  }
}

module "migration" {
  source = "../modules/container-app-job"

  deployment     = var.deployment
  backend_digest = var.backend_digest
  command        = ["npm", "run", "db:provision"]
}

# Job creation alone does not run the migration. Wait for this execution to succeed.
resource "terraform_data" "run_migration" {
  input            = { release = var.release_id, digest = var.backend_digest }
  triggers_replace = [var.release_id, var.backend_digest, module.migration.name]

  provisioner "local-exec" {
    interpreter = ["bash", "-c"]
    command     = file("${path.module}/../modules/container-app-job/migrate.sh")
    environment = {
      SUBSCRIPTION = var.deployment.subscription
      GROUP        = var.deployment.group
      JOB          = module.migration.name
    }
  }
}
