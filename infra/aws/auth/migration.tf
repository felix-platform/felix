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
  source = "../modules/ecs-task"

  deployment     = var.deployment
  backend_digest = var.backend_digest
  workload       = "migrate"
  command        = ["npm", "run", "db:provision"]
}

# Wait for the exact registered task revision before Terraform may update services.
resource "terraform_data" "run_migration" {
  input            = { release = var.release_id, digest = var.backend_digest }
  triggers_replace = [var.release_id, module.migration.arn]

  provisioner "local-exec" {
    interpreter = ["bash", "-c"]
    command     = file("${path.module}/../modules/ecs-task/migrate.sh")
    environment = {
      AWS_REGION      = var.deployment.region
      RELEASE_ID      = var.release_id
      CLUSTER         = var.deployment.cluster
      TASK_DEFINITION = module.migration.arn
      NETWORK = jsonencode({
        awsvpcConfiguration = {
          subnets        = var.deployment.subnets
          securityGroups = [var.deployment.tasks.migrate.security_group]
          assignPublicIp = "DISABLED"
        }
      })
    }
  }
}
