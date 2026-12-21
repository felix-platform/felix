# Wait for the exact registered task revision before Terraform may update services.
resource "terraform_data" "run_migration" {
  count = var.workload == "migrate" ? 1 : 0

  input            = { release = var.release_id, digest = var.backend_digest }
  triggers_replace = [var.release_id, aws_ecs_task_definition.task.arn]

  provisioner "local-exec" {
    interpreter = ["bash", "-c"]
    command     = file("${path.module}/migrate.sh")
    environment = {
      AWS_REGION      = local.target.region
      RELEASE_ID      = var.release_id
      CLUSTER         = local.target.cluster
      TASK_DEFINITION = aws_ecs_task_definition.task.arn
      NETWORK = jsonencode({
        awsvpcConfiguration = {
          subnets        = local.target.subnets
          securityGroups = [local.task.security_group]
          assignPublicIp = "DISABLED"
        }
      })
    }
  }
}
