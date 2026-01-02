# Media Server

Flask server for serving multimedia files to the BabylonJS 3D viewer.

## Setup

1. Install dependencies:
```bash
pip install -r requirements.txt
```

2. Run the server with your media directory:
```bash
python app.py /path/to/your/media/files
```

## Usage

```bash
python app.py <media_directory> [options]

Arguments:
  media_directory       Directory containing media files to serve

Options:
  -h, --help           Show help message
  -p, --port PORT      Port to run server on (default: 5000)
  --host HOST          Host to bind to (default: 0.0.0.0)
  --debug              Enable debug mode
```

Examples:
```bash
# Basic usage (accessible from any device on the network)
python app.py ./media

# Custom port
python app.py /home/user/videos --port 8000

# Debug mode
python app.py /home/user/photos --debug

# Local access only
python app.py ./media --host localhost
```

## Network Access

By default, the server listens on all network interfaces (`0.0.0.0`), making it accessible from any device on your local network:

- **From other devices**: `http://YOUR_SERVER_IP:5000`
- **From localhost**: `http://localhost:5000`
- **From same network**: `http://192.168.x.x:5000`

The frontend automatically detects and connects to the server using the same hostname you're accessing the web interface from.

## API Endpoints

- `GET /api/files` - Get list of all media files
- `GET /api/search?pattern=<regex>` - Search files by regex pattern
- `POST /api/refresh` - Force refresh file list
- `GET /api/file/<path>` - Serve a specific media file
- `GET /api/info` - Get server information

## Supported Formats

**Images:** .jpg, .jpeg, .png, .gif, .bmp, .webp, .tiff
**Videos:** .mp4, .webm, .avi, .mov, .mkv, .wmv, .flv, .m4v