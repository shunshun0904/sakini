# 本番の AWS の構成（Terraform）

手順は [docs/deployment.md](../../docs/deployment.md) の「3. AWS」にあります。

| フォルダ     | 中身                                                                                 |
| ------------ | ------------------------------------------------------------------------------------ |
| `bootstrap/` | Terraform の状態を置く S3 バケット（最初に1回だけ、手元の状態で作る）                |
| `app/`       | 本番の構成（VPC・ECS・ロードバランサー・WAF・ECR・Secrets Manager・SES・見張りなど） |

- 秘密の値は Terraform では扱いません（Secrets Manager の入れ物だけを作り、値は AWS CLI で入れる）。状態に秘密が残りません
- `terraform.tfvars` と `backend.hcl` はコミットしません（見本は `*.example`）
- プロバイダーの版は `.terraform.lock.hcl` で固定し、各 OS のチェックサム（HashiCorp の署名つき）を入れてあります
- CI（`.github/workflows/ci.yml` の Terraform）で `terraform fmt -check` と `terraform validate` を動かします
