# Job creation alone does not run the migration. Wait for this execution to succeed.
resource "terraform_data" "run_migration" {
  input            = { release = var.release_id, digest = var.backend_digest }
  triggers_replace = [var.release_id, var.backend_digest, var.command, azurerm_container_app_job.migration.id]

  provisioner "local-exec" {
    interpreter = ["bash", "-c"]
    command     = file("${path.module}/migrate.sh")
    environment = {
      SUBSCRIPTION = local.target.subscription
      GROUP        = local.target.group
      JOB          = azurerm_container_app_job.migration.name
    }
  }
}
