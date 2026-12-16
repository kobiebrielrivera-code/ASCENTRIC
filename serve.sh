cd "$(dirname "$0")"
python -m http.server 5500 >/dev/null 2>&1 &
echo "SwimProgress server running at http://localhost:5500"
