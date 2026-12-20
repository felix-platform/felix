resource "aws_ecr_repository" "image" {
  for_each             = toset(var.web_enabled ? ["web", "backend"] : ["backend"])
  name                 = "${var.name}/${each.key}"
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration {
    scan_on_push = true
  }
  tags = var.tags
}
