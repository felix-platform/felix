locals {
  logins = {
    app     = "felix_runtime"
    migrate = "felix_migrator"
  }
}

resource "random_password" "postgres" {
  for_each    = local.logins
  length      = 40
  special     = false
  min_upper   = 2
  min_lower   = 2
  min_numeric = 2
}

resource "aws_db_subnet_group" "postgres" {
  name       = var.name
  subnet_ids = var.subnet_ids
  tags       = var.tags
}

resource "aws_db_instance" "postgres" {
  identifier                 = var.name
  engine                     = "postgres"
  engine_version             = "17"
  instance_class             = var.instance_class
  db_name                    = var.database
  username                   = local.logins.migrate
  password                   = random_password.postgres["migrate"].result
  port                       = 5432
  db_subnet_group_name       = aws_db_subnet_group.postgres.name
  vpc_security_group_ids     = [var.security_group_id]
  publicly_accessible        = false
  multi_az                   = var.production
  storage_type               = "gp3"
  storage_encrypted          = true
  allocated_storage          = 32
  max_allocated_storage      = var.production ? 512 : 128
  auto_minor_version_upgrade = true
  backup_retention_period    = var.production ? 35 : 7
  delete_automated_backups   = false
  copy_tags_to_snapshot      = true
  deletion_protection        = true
  final_snapshot_identifier  = "${var.name}-final"
  tags                       = var.tags

  lifecycle {
    prevent_destroy = true
  }
}
