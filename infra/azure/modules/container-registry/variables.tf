variable "resource_group" {
  type = object({
    name     = string
    location = string
    tags     = map(string)
  })
}

variable "name" {
  type = string
}

variable "pull_principal_ids" {
  type = map(string)
}
