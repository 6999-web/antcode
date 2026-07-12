# Ansible Node Deployment

This directory contains the batch deployment assets for public-node rollout against the main server `81.70.202.191`.

## Files

- `group_vars/all.yml`
  Global deployment defaults. It already points node registration and llmproxy access to `81.70.202.191`.
- `playbooks/deploy_nodes.yml`
  Installs Docker, uploads the node offline package, loads images, and starts `sandboxnode`.
- `playbooks/check_nodes.yml`
  Runs the bundled node health check on every target host.

## Generate inventory

Generate the inventory from `deploy/nodes.tokens.csv`:

```bash
python3 deploy/generate_ansible_inventory.py deploy/nodes.tokens.csv
```

The generated file will be written to:

```text
deploy/ansible/inventory.ini
```

## Run deployment

Make sure the main server has already:

- created matching node records in the admin UI
- stored the same token value for each node
- exposed `8080` and `8081` to the public nodes

Then run:

```bash
ansible-playbook -i deploy/ansible/inventory.ini deploy/ansible/playbooks/deploy_nodes.yml
```

## Run validation

```bash
ansible-playbook -i deploy/ansible/inventory.ini deploy/ansible/playbooks/check_nodes.yml
```
