output "services" {
  value = { for key, service in aws_ecs_service.app : service.name => module.task[key].arn }
}

output "origin" {
  value = var.deployment.origin
}
