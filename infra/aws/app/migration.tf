variable "release_id" {
  description = "A unique identifier for this release attempt, including retries."
  type        = string
  nullable    = false
  validation {
    condition     = length(trimspace(var.release_id)) > 0
    error_message = "Provide a release identifier."
  }
}

variable "command" {
  description = "Database migration command in the backend image."
  type        = list(string)
  nullable    = false
  validation {
    condition     = length(var.command) > 0
    error_message = "Supply the database migration command."
  }
}

module "migration" {
  source = "../modules/ecs-task"

  deployment     = var.deployment
  release_id     = var.release_id
  backend_digest = var.backend_digest
  workload       = "migrate"
  command        = var.command
}
