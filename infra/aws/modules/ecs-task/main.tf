locals {
  api    = var.workload == "api"
  worker = var.workload == "worker"
  target = var.deployment
  task   = local.target.tasks[var.workload]
  logs = {
    logDriver = "awslogs"
    options = {
      awslogs-group         = local.task.log_group
      awslogs-region        = local.target.region
      awslogs-stream-prefix = "felix"
    }
  }
  backend = {
    name             = var.workload
    image            = "${local.target.registry}/backend@${var.backend_digest}"
    essential        = true
    logConfiguration = local.logs
    secrets          = [for name, arn in local.task.secrets : { name = name, valueFrom = arn }]
    command          = var.command
    environment      = local.api ? [{ name = "APP_ORIGIN", value = local.target.origin }] : []
    mountPoints      = local.worker ? [{ sourceVolume = "output", containerPath = var.worker_output_path, readOnly = false }] : []
    stopTimeout      = local.worker ? 120 : 30
  }
  web = local.api && var.web_digest != null ? [{
    name             = "web"
    image            = "${local.target.registry}/web@${var.web_digest}"
    essential        = true
    portMappings     = [{ containerPort = 8080, protocol = "tcp" }]
    logConfiguration = local.logs
  }] : []
}

resource "aws_ecs_task_definition" "task" {
  family                   = "${local.target.name}-${var.workload}"
  skip_destroy             = true
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = local.api ? "1024" : "512"
  memory                   = local.api ? "2048" : "1024"
  execution_role_arn       = local.task.execution_role
  task_role_arn            = local.worker ? local.target.storage.task_role_arn : null
  container_definitions    = jsonencode(concat([local.backend], local.web))
  tags                     = local.target.tags

  dynamic "volume" {
    for_each = local.worker ? [local.target.storage] : []
    content {
      name = "output"
      efs_volume_configuration {
        file_system_id     = volume.value.file_system_id
        transit_encryption = "ENABLED"
        authorization_config {
          access_point_id = volume.value.access_point_id
          iam             = "ENABLED"
        }
      }
    }
  }

  lifecycle {
    create_before_destroy = true
    precondition {
      condition     = !local.api || var.web_digest != null
      error_message = "An API task must include the web image digest."
    }
    precondition {
      condition     = var.workload != "migrate" || try(length(var.command) > 0, false)
      error_message = "Supply the migration command."
    }
  }
}
