resource "aws_security_group" "files" {
  name   = "${var.name}-files"
  vpc_id = var.vpc_id
  tags   = var.tags
}

resource "aws_vpc_security_group_ingress_rule" "worker" {
  security_group_id            = aws_security_group.files.id
  referenced_security_group_id = var.worker_security_group_id
  ip_protocol                  = "tcp"
  from_port                    = 2049
  to_port                      = 2049
}

resource "aws_vpc_security_group_egress_rule" "files" {
  security_group_id            = var.worker_security_group_id
  referenced_security_group_id = aws_security_group.files.id
  ip_protocol                  = "tcp"
  from_port                    = 2049
  to_port                      = 2049
}

resource "aws_efs_file_system" "output" {
  encrypted = true
  tags      = merge(var.tags, { Name = "${var.name}-output" })
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_efs_mount_target" "output" {
  count           = length(var.subnet_ids)
  file_system_id  = aws_efs_file_system.output.id
  subnet_id       = var.subnet_ids[count.index]
  security_groups = [aws_security_group.files.id]
}

resource "aws_efs_access_point" "output" {
  file_system_id = aws_efs_file_system.output.id
  posix_user {
    uid = 1000
    gid = 1000
  }
  root_directory {
    path = "/output"
    creation_info {
      owner_uid   = 1000
      owner_gid   = 1000
      permissions = "0700"
    }
  }
  tags = var.tags
}

resource "aws_iam_role" "worker" {
  name = "${var.name}-worker-files"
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

resource "aws_efs_file_system_policy" "output" {
  file_system_id = aws_efs_file_system.output.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = aws_iam_role.worker.arn }
      Action    = ["elasticfilesystem:ClientMount", "elasticfilesystem:ClientWrite"]
      Resource  = aws_efs_file_system.output.arn
      Condition = {
        StringEquals = { "elasticfilesystem:AccessPointArn" = aws_efs_access_point.output.arn }
        Bool         = { "aws:SecureTransport" = "true" }
      }
    }]
  })
}
