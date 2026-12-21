locals {
  api_environment = {
    ORIGIN     = var.deployment.origin
    DEPLOYMENT = var.deployment.environment
  }
}

module "task" {
  source     = "../modules/ecs-task"
  depends_on = [terraform_data.run_migration]

  deployment      = var.deployment
  workload        = "api"
  backend_digest  = var.backend_digest
  api_environment = local.api_environment
}

resource "aws_ecs_service" "api" {
  name            = "${var.deployment.name}-api"
  cluster         = var.deployment.cluster
  task_definition = module.task.arn
  launch_type     = "FARGATE"
  desired_count   = var.deployment.environment == "production" ? 2 : 1
  tags            = var.deployment.tags

  network_configuration {
    assign_public_ip = false
    subnets          = var.deployment.subnets
    security_groups  = [var.deployment.tasks.api.security_group]
  }

  load_balancer {
    target_group_arn = var.deployment.target_group
    container_name   = "api"
    container_port   = 8080
  }

  health_check_grace_period_seconds  = 90
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  availability_zone_rebalancing      = "ENABLED"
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
  value = { (aws_ecs_service.api.name) = module.task.arn }
}

moved {
  from = module.apps.module.task["api"]
  to   = module.task
}

moved {
  from = module.apps.aws_ecs_service.app["api"]
  to   = aws_ecs_service.api
}
