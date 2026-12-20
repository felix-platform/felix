locals {
  target    = var.deployment
  workloads = toset(local.target.worker_enabled ? ["api", "worker"] : ["api"])
}

module "task" {
  source   = "../ecs-task"
  for_each = local.workloads

  deployment          = local.target
  felix_idp_client_id = each.key == "api" ? var.felix_idp_client_id : null
  workload            = each.key
  backend_digest      = var.backend_digest
  web_digest          = each.key == "api" ? var.web_digest : null
  command             = each.key == "worker" ? ["node", "node_modules/.bin/felix", "worker"] : null
  worker_output_path  = var.worker_output_path
}

resource "aws_ecs_service" "app" {
  for_each        = local.workloads
  name            = "${local.target.name}-${each.key}"
  cluster         = local.target.cluster
  task_definition = module.task[each.key].arn
  launch_type     = "FARGATE"
  desired_count   = each.key == "api" && local.target.environment == "production" ? 2 : 1
  tags            = local.target.tags

  network_configuration {
    assign_public_ip = false
    subnets          = local.target.subnets
    security_groups  = [local.target.tasks[each.key].security_group]
  }

  dynamic "load_balancer" {
    for_each = each.key == "api" ? [local.target.target_group] : []
    content {
      target_group_arn = load_balancer.value
      container_name   = local.target.felix_auth ? "api" : "web"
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
