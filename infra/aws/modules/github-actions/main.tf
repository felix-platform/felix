data "aws_iam_openid_connect_provider" "github" {
  url = "https://token.actions.githubusercontent.com"
}

locals {
  prefix   = "${var.name}-${var.environment}"
  state    = var.bucket == null ? null : "arn:aws:s3:::${var.bucket}/release/${var.name}/${var.environment}"
  ecs      = "arn:aws:ecs:${var.region}:${var.account}"
  cluster  = "${local.ecs}:cluster/${local.prefix}"
  service  = "${local.ecs}:service/${local.prefix}/${local.prefix}-*"
  family   = "${local.ecs}:task-definition/${local.prefix}-*:*"
  registry = "arn:aws:ecr:${var.region}:${var.account}:repository/${local.prefix}/*"
  staging  = "arn:aws:ecr:${var.region}:${var.staging_account}:repository/${var.name}-staging/*"

  # Only the independent Auth release uses Terraform state.
  auth_state_access = flatten([for bucket in var.bucket[*] : [
    {
      Effect   = "Allow"
      Action   = ["s3:ListBucket", "s3:GetBucketLocation"]
      Resource = "arn:aws:s3:::${bucket}"
    },
    {
      Effect   = "Allow"
      Action   = ["s3:GetObject", "s3:PutObject"]
      Resource = "${local.state}/*"
    },
    {
      Effect   = "Allow"
      Action   = "s3:DeleteObject"
      Resource = "${local.state}/*.tflock"
    }
  ]])
}

resource "aws_iam_role" "release" {
  name = "${local.prefix}-release"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = data.aws_iam_openid_connect_provider.github.arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = {
          "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          "token.actions.githubusercontent.com:sub" = "repo:${var.repository}:environment:${var.github_environment}"
        }
      }
    }]
  })
  tags = var.tags
}

resource "aws_iam_role_policy" "release" {
  name = "release"
  role = aws_iam_role.release.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat(local.auth_state_access, [
      {
        Effect   = "Allow"
        Action   = ["ecr:GetAuthorizationToken", "ecs:DescribeTaskDefinition"]
        Resource = "*"
      },
      {
        Effect   = "Allow"
        Action   = ["ecr:DescribeImages", "ecr:DescribeRepositories", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage"]
        Resource = local.registry
      },
      {
        Effect   = "Allow"
        Action   = ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:BatchCheckLayerAvailability"]
        Resource = var.read_staging_images ? [local.registry, local.staging] : [local.registry]
      },
      {
        Effect   = "Allow"
        Action   = ["ecs:DescribeClusters"]
        Resource = local.cluster
      },
      {
        Effect   = "Allow"
        Action   = var.bucket == null ? ["ecs:DescribeServices", "ecs:UpdateService"] : ["ecs:CreateService", "ecs:DescribeServices", "ecs:UpdateService"]
        Resource = local.service
      },
      {
        Effect   = "Allow"
        Action   = ["ecs:RegisterTaskDefinition"]
        Resource = local.family
      },
      {
        Effect   = "Allow"
        Action   = ["ecs:ListTagsForResource", "ecs:TagResource", "ecs:UntagResource"]
        Resource = [local.service, local.family]
      },
      {
        Effect    = "Allow"
        Action    = "ecs:RunTask"
        Resource  = "${local.ecs}:task-definition/${local.prefix}-migrate:*"
        Condition = { ArnEquals = { "ecs:cluster" = local.cluster } }
      },
      {
        Effect    = "Allow"
        Action    = ["ecs:ListTasks", "ecs:DescribeTasks"]
        Resource  = "*"
        Condition = { ArnEquals = { "ecs:cluster" = local.cluster } }
      },
      {
        Effect    = "Allow"
        Action    = "iam:PassRole"
        Resource  = var.execution_roles
        Condition = { StringEquals = { "iam:PassedToService" = "ecs-tasks.amazonaws.com" } }
      }
    ])
  })
}
