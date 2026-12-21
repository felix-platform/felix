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
  release_id     = var.release_id
  backend_digest = var.backend_digest
  command        = ["npm", "run", "db:provision"]
}
