# Contributing to Rationo

Thank you for considering contributing to Rationo! This is an open-source,
self-hosted meal planning app, and we welcome all contributions.

## Getting Started

1. Fork the repository
2. Clone your fork: `git clone https://github.com/YOUR-USERNAME/rationo.git`
3. Set up the development environment:
   ```bash
   cd rationo
   npm install
   docker compose -f docker/docker-compose.yml up -d postgres redis
   cp .env.example .env
   npm run db:push
   npm run dev
   ```

## Development Workflow

- **Code style**: TypeScript strict mode. Run `npm run typecheck` before committing.
- **Testing**: Add tests for new features. Run `npm run test` to run all tests.
- **Commits**: Use descriptive commit messages. Prefix with the area (e.g., `feat(planner): add plan item reordering`).

## Project Structure

```
rationo/
  apps/
    api/     — Hono.js backend server
    web/     — Next.js 15 frontend
  packages/
    shared/  — Shared TypeScript types
    database/ — Drizzle ORM schema + migrations
  docs/     — Documentation
  docker/   — Docker Compose + Dockerfiles
```

## Pull Request Process

1. Ensure your code passes typecheck and lint
2. Update documentation if you change behavior
3. Create a PR with a clear description of what and why

## Code of Conduct

Be respectful, constructive, and inclusive. We're all here to make meal planning better.

## License

By contributing, you agree that your contributions will be licensed under the MIT License.