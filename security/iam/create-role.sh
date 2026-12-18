#!/usr/bin/env bash
# Creates the feedback-tagging-nova-invoker role: it can call Amazon Nova Micro and nothing else.
# Usage: CALLER_ROLE_ARN=arn:aws:iam::<account>:role/<role-allowed-to-assume-it> ./create-role.sh
set -euo pipefail
cd "$(dirname "$0")"
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
: "${CALLER_ROLE_ARN:?set CALLER_ROLE_ARN to the role that may assume this one}"
ROLE=feedback-tagging-nova-invoker
aws iam create-role --role-name "$ROLE" --max-session-duration 3600 \
  --description "Coursework demo: invoke Amazon Nova Micro only" \
  --assume-role-policy-document "$(envsubst < nova-invoker-trust.json)" --query Role.Arn --output text
aws iam put-role-policy --role-name "$ROLE" --policy-name invoke-nova-micro-only \
  --policy-document "$(envsubst < nova-invoker-policy.json)"
echo "Created $ROLE with policy invoke-nova-micro-only"
