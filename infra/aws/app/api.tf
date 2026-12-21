variable "felix_idp_client_id" {
  description = "Public client ID issued manually in this environment's Felix Auth console."
  type        = string
  default     = null
  validation {
    condition     = local.issuer == null || can(regex("^[A-Za-z0-9_-]{8,128}$", var.felix_idp_client_id))
    error_message = "Provide the public client ID issued in this environment's Felix Auth console."
  }
}

locals {
  target    = var.deployment
  workloads = var.provision_services ? toset(local.target.worker_enabled ? ["api", "worker"] : ["api"]) : toset([])
  issuer    = try(var.deployment.felix_idp_issuer, null)
  api_environment = merge(
    { APP_ORIGIN = var.deployment.origin },
    local.issuer == null ? {} : {
      FELIX_IDP_ISSUER    = local.issuer
      FELIX_IDP_CLIENT_ID = var.felix_idp_client_id
    }
  )
}

module "task" {
  source   = "../modules/ecs-task"
  for_each = local.workloads

  deployment         = local.target
  api_environment    = each.key == "api" ? local.api_environment : {}
  workload           = each.key
  backend_digest     = var.backend_digest
  web_digest         = each.key == "api" ? var.web_digest : null
  command            = each.key == "worker" ? local.worker_command : null
  worker_output_path = var.worker_output_path
}

resource "aws_ecs_service" "app" {
  for_each        = local.workloads
  name            = "${local.target.name}-${each.key}"
  cluster         = local.target.cluster
  task_definition = module.task[each.key].arn
  launch_type     = "FARGATE"
  desired_count   = each.key == "api" && local.target.environment == "production" ? 2 : 1
  tags            = local.target.tags

  # Only application releases select the serving task revision after creation.
  lifecycle {
    ignore_changes = [task_definition]
  }

  network_configuration {
    assign_public_ip = false
    subnets          = local.target.subnets
    security_groups  = [local.target.tasks[each.key].security_group]
  }

  dynamic "load_balancer" {
    for_each = each.key == "api" ? [local.target.target_group] : []
    content {
      target_group_arn = load_balancer.value
      container_name   = "web"
      container_port   = 8080
    }
  }

  health_check_grace_period_seconds  = each.key == "api" ? 90 : null
  deployment_minimum_healthy_percent = each.key == "api" ? 100 : 0
  deployment_maximum_percent         = each.key == "api" ? 200 : 100
  availability_zone_rebalancing      = each.key == "api" ? "ENABLED" : "DISABLED"
  wait_for_steady_state              = true
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  timeouts {
    create = "15m"
    update = "15m"
  }
}

output "origin" {
  value = var.deployment.origin
}

output "services" {
  value = { for service in aws_ecs_service.app : service.name => service.task_definition }
}

# Optionally pin a new infrastructure template for the next CLI release.
output "task_templates" {
  value = merge({ migrate = module.migration.arn }, { for role, task in module.task : role => task.arn })
}
