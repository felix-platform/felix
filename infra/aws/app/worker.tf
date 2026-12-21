variable "worker_output_path" {
  type    = string
  default = "/app/apps/api/output"
}

locals {
  worker_command = ["node", "node_modules/.bin/felix", "worker"]
}
