data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  production = var.environment == "production"
  name       = "${var.name}-${var.environment}"
  tags       = merge(var.tags, { application = var.name, environment = var.environment })
  tasks      = toset(concat(["api", "migrate"], var.worker_enabled ? ["worker"] : []))
}

module "network" {
  source = "../network"

  name       = local.name
  cidr       = var.vpc_cidr
  production = local.production
  tasks      = local.tasks
  tags       = local.tags
}

module "ingress" {
  source = "../ingress"

  health_path       = var.health_path
  name              = local.name
  hostname          = var.hostname
  hosted_zone_id    = var.hosted_zone_id
  vpc_id            = module.network.vpc_id
  public_subnet_ids = module.network.public_subnet_ids
  security_group_id = module.network.alb_security_group_id
  tags              = local.tags
}

module "postgresql" {
  source = "../postgresql"

  name              = local.name
  database          = var.name
  instance_class    = var.postgres_instance_class
  production        = local.production
  subnet_ids        = module.network.database_subnet_ids
  security_group_id = module.network.database_security_group_id
  tags              = local.tags
}

module "container_registry" {
  source = "../container-registry"

  web_enabled = var.web_enabled
  name        = local.name
  tags        = local.tags
}

module "secrets" {
  source = "../secrets"

  manual_secret_names = var.manual_secret_names
  session_secret_name = var.session_secret_name
  admin_secret_name   = var.admin_secret_name
  name                = local.name
  database_urls       = module.postgresql.database_urls
  tags                = local.tags
}

module "storage" {
  source = "../storage"
  count  = var.worker_enabled ? 1 : 0

  name                     = local.name
  vpc_id                   = module.network.vpc_id
  subnet_ids               = module.network.app_subnet_ids
  worker_security_group_id = module.network.task_security_group_ids.worker
  tags                     = local.tags
}

module "ecs" {
  source = "../ecs"

  name            = local.name
  tasks           = local.tasks
  repositories    = module.container_registry.arns
  secrets         = module.secrets.task_secrets
  security_groups = module.network.task_security_group_ids
  tags            = local.tags
}
