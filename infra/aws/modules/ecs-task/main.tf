locals {
  api    = var.workload == "api"
  worker = var.workload == "worker"
  target = var.deployment
  auth   = local.target.felix_auth
  task   = local.target.tasks[var.workload]
  api_environment = merge(
    local.auth ? { ORIGIN = local.target.origin, DEPLOYMENT = local.target.environment } : { APP_ORIGIN = local.target.origin },
    local.target.felix_idp_issuer == null ? {} : {
      FELIX_IDP_ISSUER    = local.target.felix_idp_issuer
      FELIX_IDP_CLIENT_ID = var.felix_idp_client_id
    }
  )
  logs = {
    logDriver = "awslogs"
    options = {
      awslogs-group         = local.task.log_group
      awslogs-region        = local.target.region
      awslogs-stream-prefix = "felix"
    }
  }
  backend = merge({
    name             = var.workload
    image            = "${local.target.registry}/backend@${var.backend_digest}"
    essential        = true
    logConfiguration = local.logs
    secrets          = [for name, arn in local.task.secrets : { name = name, valueFrom = arn }]
    command          = local.auth && var.workload == "migrate" ? ["npm", "run", "db:provision"] : var.command
    environment      = [for key, value in local.api_environment : { name = key, value = value } if local.api]
    mountPoints      = local.worker ? [{ sourceVolume = "output", containerPath = var.worker_output_path, readOnly = false }] : []
    stopTimeout      = local.worker ? 120 : 30
  }, local.api && local.auth ? { portMappings = [{ containerPort = 8080, protocol = "tcp" }] } : {})
  web = local.api && !local.auth && var.web_digest != null ? [{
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
      condition     = !local.api || local.target.felix_idp_issuer == null || can(regex("^[A-Za-z0-9_-]{8,128}$", var.felix_idp_client_id))
      error_message = "Provide the public client ID issued in this environment's Felix Auth console."
    }
    precondition {
      condition     = !local.api || local.target.felix_idp_issuer == null || (length(local.task.secrets) == 1 && contains(keys(local.task.secrets), "DATABASE_URL"))
      error_message = "A managed application API only needs DATABASE_URL. Refresh the AWS deployment output."
    }
    precondition {
      condition     = local.auth ? (!local.target.worker_enabled && !local.worker && var.web_digest == null && var.command == null) : (!local.api || var.web_digest != null)
      error_message = "Felix Auth runs alone with its built-in commands. Application API tasks require a web digest."
    }
    precondition {
      condition     = local.auth || var.workload != "migrate" || try(length(var.command) > 0, false)
      error_message = "Supply the migration command."
    }
  }
}
