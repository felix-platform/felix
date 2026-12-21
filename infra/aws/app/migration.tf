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
  backend_digest = var.backend_digest
  workload       = "migrate"
  command        = var.command
}
