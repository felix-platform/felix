output "registry" {
  value = trimsuffix(aws_ecr_repository.image["backend"].repository_url, "/backend")
}

output "arns" {
  value = { for key, repo in aws_ecr_repository.image : key => repo.arn }
}
