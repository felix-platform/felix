output "cluster" {
  value = aws_ecs_cluster.app.name
}

output "tasks" {
  value = {
    for key in var.tasks : key => {
      execution_role = aws_iam_role.execution[key].arn
      security_group = var.security_groups[key]
      log_group      = aws_cloudwatch_log_group.task[key].name
      secrets        = var.secrets[key]
    }
  }
}
