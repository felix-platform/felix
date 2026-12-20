resource "aws_ecs_cluster" "app" {
  name = var.name
  tags = var.tags
}

resource "aws_cloudwatch_log_group" "task" {
  for_each          = var.tasks
  name              = "/ecs/${var.name}/${each.key}"
  retention_in_days = 30
  tags              = var.tags
}

resource "aws_iam_role" "execution" {
  for_each = var.tasks
  name     = "${var.name}-${each.key}-execution"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
  tags = var.tags
}

resource "aws_iam_role_policy" "execution" {
  for_each = var.tasks
  role     = aws_iam_role.execution[each.key].id
  name     = "pull-log-and-load"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["ecr:GetAuthorizationToken"]
        Resource = "*"
      },
      {
        Effect   = "Allow"
        Action   = ["ecr:BatchCheckLayerAvailability", "ecr:GetDownloadUrlForLayer", "ecr:BatchGetImage"]
        Resource = each.key == "api" ? values(var.repositories) : [var.repositories.backend]
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.task[each.key].arn}:*"
      },
      {
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = values(var.secrets[each.key])
      }
    ]
  })
}
