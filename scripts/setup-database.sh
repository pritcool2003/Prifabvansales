#!/bin/bash

# PostgreSQL Database Setup Script for Vansales
echo "🚀 Setting up PostgreSQL database for Vansales..."

# Check if Docker is installed
if ! command -v docker &> /dev/null; then
    echo "❌ Docker is not installed. Please install Docker first:"
    echo "   - macOS: https://docs.docker.com/desktop/mac/install/"
    echo "   - Windows: https://docs.docker.com/desktop/windows/install/"
    echo "   - Linux: https://docs.docker.com/engine/install/"
    exit 1
fi

# Check if Docker Compose is available
if ! command -v docker-compose &> /dev/null && ! docker compose version &> /dev/null; then
    echo "❌ Docker Compose is not available. Please install Docker Compose."
    exit 1
fi

echo "✅ Docker is installed and ready"

# Start PostgreSQL container
echo "🐘 Starting PostgreSQL container..."
if command -v docker-compose &> /dev/null; then
    docker-compose up -d postgres
else
    docker compose up -d postgres
fi

# Wait for PostgreSQL to be ready
echo "⏳ Waiting for PostgreSQL to be ready..."
sleep 10

# Check if PostgreSQL is running
if docker ps | grep -q postgres; then
    echo "✅ PostgreSQL container is running"
else
    echo "❌ Failed to start PostgreSQL container"
    exit 1
fi

# Test database connection
echo "🔍 Testing database connection..."
if docker exec -it $(docker ps -q -f name=postgres) pg_isready -U postgres; then
    echo "✅ Database connection successful"
else
    echo "❌ Database connection failed"
    exit 1
fi

echo ""
echo "🎉 PostgreSQL setup complete!"
echo ""
echo "📋 Database Details:"
echo "   Host: localhost"
echo "   Port: 5432"
echo "   Database: vansales"
echo "   Username: postgres"
echo "   Password: vansales123"
echo ""
echo "🔗 Connection String:"
echo "   DATABASE_URL=postgresql://postgres:vansales123@localhost:5432/vansales?schema=public"
echo ""
echo "📝 Next Steps:"
echo "   1. Run: npm run db:migrate"
echo "   2. Run: npm run db:seed"
echo "   3. Start your application: npm run dev"
echo ""
echo "🛠️  Useful Commands:"
echo "   - View logs: docker logs \$(docker ps -q -f name=postgres)"
echo "   - Stop database: docker-compose down"
echo "   - Connect to database: docker exec -it \$(docker ps -q -f name=postgres) psql -U postgres -d vansales"