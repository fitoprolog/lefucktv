#!/usr/bin/env python3

import os
import re
import sys
import argparse
import hashlib
import subprocess
from flask import Flask, jsonify, request, send_file
from flask_cors import CORS
from pathlib import Path
import mimetypes
from PIL import Image
import io
import threading
from concurrent.futures import ThreadPoolExecutor

app = Flask(__name__)
CORS(app,
     origins="*",  # Allow all origins
     methods=["GET", "POST", "OPTIONS"],  # Allow all needed methods
     allow_headers=["Content-Type", "Authorization"],
     supports_credentials=True)
# Configuration
SUPPORTED_EXTENSIONS = {
    'images': ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.tiff'],
    'videos': ['.mp4', '.webm', '.avi', '.mov', '.mkv', '.wmv', '.flv', '.m4v']
}

class MediaFileManager:
    def __init__(self, media_dir):
        self.media_dir = Path(media_dir)
        self._file_cache = []
        self._cache_valid = False
        self.thumbnail_cache_dir = self.media_dir / '.thumbnails'
        self.thumbnail_cache_dir.mkdir(exist_ok=True)
        self.thumbnail_executor = ThreadPoolExecutor(max_workers=4)
        self.thumbnail_cache = {}  # In-memory cache for fast access

    def _is_media_file(self, file_path):
        """Check if file is a supported media file"""
        extension = file_path.suffix.lower()
        all_extensions = SUPPORTED_EXTENSIONS['images'] + SUPPORTED_EXTENSIONS['videos']
        return extension in all_extensions

    def _get_file_type(self, file_path):
        """Determine if file is image or video"""
        extension = file_path.suffix.lower()
        if extension in SUPPORTED_EXTENSIONS['images']:
            return 'image'
        elif extension in SUPPORTED_EXTENSIONS['videos']:
            return 'video'
        return 'unknown'

    def _scan_directory(self):
        """Scan media directory for supported files"""
        files = []
        if not self.media_dir.exists():
            return files

        for file_path in self.media_dir.rglob('*'):
            if file_path.is_file() and self._is_media_file(file_path):
                # Skip files in .thumbnails directory
                relative_path = file_path.relative_to(self.media_dir)
                if '.thumbnails' in relative_path.parts:
                    continue

                files.append({
                    'name': file_path.name,
                    'path': str(relative_path),
                    'full_path': str(file_path),
                    'size': file_path.stat().st_size,
                    'type': self._get_file_type(file_path),
                    'mime_type': mimetypes.guess_type(str(file_path))[0],
                    'modified': file_path.stat().st_mtime
                })

        # Sort by name
        files.sort(key=lambda x: x['name'].lower())
        return files

    def get_files(self, force_refresh=False):
        """Get list of media files, with optional caching"""
        if force_refresh or not self._cache_valid:
            self._file_cache = self._scan_directory()
            self._cache_valid = True
        return self._file_cache

    def search_files(self, pattern, force_refresh=False):
        """Search files using regex pattern"""
        files = self.get_files(force_refresh)
        if not pattern:
            return files

        try:
            regex = re.compile(pattern, re.IGNORECASE)
            return [file for file in files if regex.search(file['name']) or regex.search(file['path'])]
        except re.error:
            # Invalid regex, return empty list
            return []

    def refresh_cache(self):
        """Force refresh the file cache"""
        self._cache_valid = False
        return self.get_files(force_refresh=True)

    def _get_file_hash(self, file_path):
        """Generate a hash for the file based on path and modification time"""
        stat = file_path.stat()
        hash_string = f"{file_path}_{stat.st_mtime}_{stat.st_size}"
        return hashlib.md5(hash_string.encode()).hexdigest()

    def _get_thumbnail_path(self, file_path):
        """Get the thumbnail file path for a given media file"""
        file_hash = self._get_file_hash(file_path)
        return self.thumbnail_cache_dir / f"{file_hash}.jpg"

    def _generate_image_thumbnail(self, file_path, thumbnail_path):
        """Generate thumbnail for image files"""
        try:
            with Image.open(file_path) as img:
                # Convert to RGB if necessary
                if img.mode in ('RGBA', 'P'):
                    img = img.convert('RGB')

                # Create thumbnail maintaining aspect ratio
                img.thumbnail((150, 150), Image.Resampling.LANCZOS)

                # Save thumbnail
                img.save(thumbnail_path, 'JPEG', quality=85)
                return True
        except Exception as e:
            print(f"Error generating image thumbnail for {file_path}: {e}")
            return False

    def _generate_video_thumbnail(self, file_path, thumbnail_path):
        """Generate thumbnail for video files using ffmpeg"""
        try:
            # Use ffmpeg to extract frame at 5 seconds or 10% of duration
            cmd = [
                'ffmpeg',
                '-i', str(file_path),
                '-ss', '00:00:05',  # Seek to 5 seconds
                '-vframes', '1',    # Extract 1 frame
                '-vf', 'scale=150:150:force_original_aspect_ratio=decrease,pad=150:150:(ow-iw)/2:(oh-ih)/2',
                '-y',               # Overwrite output file
                str(thumbnail_path)
            ]

            result = subprocess.run(cmd, capture_output=True, timeout=30)
            if result.returncode == 0:
                return True
            else:
                # Fallback: try at 1 second
                cmd[cmd.index('-ss') + 1] = '00:00:01'
                result = subprocess.run(cmd, capture_output=True, timeout=30)
                return result.returncode == 0

        except Exception as e:
            print(f"Error generating video thumbnail for {file_path}: {e}")
            return False

    def get_thumbnail(self, file_path_str):
        """Get or generate thumbnail for a file"""
        file_path = self.media_dir / file_path_str

        if not file_path.exists():
            return None

        # Check if thumbnail is cached in memory
        if file_path_str in self.thumbnail_cache:
            return self.thumbnail_cache[file_path_str]

        thumbnail_path = self._get_thumbnail_path(file_path)

        # Check if thumbnail exists and is newer than source file
        if thumbnail_path.exists():
            if thumbnail_path.stat().st_mtime >= file_path.stat().st_mtime:
                self.thumbnail_cache[file_path_str] = thumbnail_path
                return thumbnail_path

        # Generate thumbnail
        file_type = self._get_file_type(file_path)

        if file_type == 'image':
            success = self._generate_image_thumbnail(file_path, thumbnail_path)
        elif file_type == 'video':
            success = self._generate_video_thumbnail(file_path, thumbnail_path)
        else:
            return None

        if success and thumbnail_path.exists():
            self.thumbnail_cache[file_path_str] = thumbnail_path
            return thumbnail_path

        return None

    def pregenerate_thumbnails(self, files):
        """Pre-generate thumbnails for all files in background"""
        def generate_thumbnail_task(file_info):
            try:
                self.get_thumbnail(file_info['path'])
            except Exception as e:
                print(f"Error pre-generating thumbnail for {file_info['path']}: {e}")

        # Submit thumbnail generation tasks to thread pool
        futures = []
        for file_info in files:
            if file_info['type'] in ['image', 'video']:
                future = self.thumbnail_executor.submit(generate_thumbnail_task, file_info)
                futures.append(future)

        return len(futures)

# Global file manager (will be initialized in main)
file_manager = None

@app.route('/api/files', methods=['GET'])
def get_files():
    """Get list of all media files"""
    try:
        files = file_manager.get_files()

        # Trigger background thumbnail pre-generation
        thumbnail_tasks = file_manager.pregenerate_thumbnails(files)

        # Add thumbnail URL to each file
        for file_info in files:
            if file_info['type'] in ['image', 'video']:
                file_info['thumbnail_url'] = f"/api/thumbnail/{file_info['path']}"

        return jsonify({
            'success': True,
            'files': files,
            'count': len(files),
            'thumbnail_tasks_started': thumbnail_tasks
        })
    except Exception as e:
        return jsonify({
            'success': False,
            'error': str(e)
        }), 500

@app.route('/api/search', methods=['GET'])
def search_files():
    """Search files by regex pattern"""
    pattern = request.args.get('pattern', '')
    force_refresh = request.args.get('refresh', 'false').lower() == 'true'

    try:
        files = file_manager.search_files(pattern, force_refresh)

        # Trigger background thumbnail pre-generation for search results
        thumbnail_tasks = file_manager.pregenerate_thumbnails(files)

        # Add thumbnail URL to each file
        for file_info in files:
            if file_info['type'] in ['image', 'video']:
                file_info['thumbnail_url'] = f"/api/thumbnail/{file_info['path']}"

        return jsonify({
            'success': True,
            'files': files,
            'count': len(files),
            'pattern': pattern,
            'thumbnail_tasks_started': thumbnail_tasks
        })
    except Exception as e:
        return jsonify({
            'success': False,
            'error': str(e)
        }), 500

@app.route('/api/refresh', methods=['POST'])
def refresh_files():
    """Force refresh the file list"""
    try:
        files = file_manager.refresh_cache()
        return jsonify({
            'success': True,
            'message': 'File list refreshed',
            'files': files,
            'count': len(files)
        })
    except Exception as e:
        return jsonify({
            'success': False,
            'error': str(e)
        }), 500

@app.route('/api/file/<path:file_path>')
def serve_file(file_path):
    """Serve a media file"""
    try:
        full_path = file_manager.media_dir / file_path
        if not full_path.exists() or not full_path.is_file():
            return jsonify({'error': 'File not found'}), 404

        # Security check: ensure file is within media directory
        try:
            full_path.resolve().relative_to(file_manager.media_dir.resolve())
        except ValueError:
            return jsonify({'error': 'Access denied'}), 403

        from flask import send_file
        return send_file(full_path)
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/thumbnail/<path:file_path>')
def serve_thumbnail(file_path):
    """Serve a thumbnail for a media file"""
    try:
        thumbnail_path = file_manager.get_thumbnail(file_path)

        if thumbnail_path and thumbnail_path.exists():
            return send_file(thumbnail_path, mimetype='image/jpeg')
        else:
            # Return a placeholder or 404
            return jsonify({'error': 'Thumbnail not available'}), 404

    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/info')
def get_info():
    """Get server information"""
    return jsonify({
        'media_directory': str(file_manager.media_dir.absolute()),
        'supported_extensions': SUPPORTED_EXTENSIONS,
        'server_status': 'running'
    })

def main():
    parser = argparse.ArgumentParser(description='3D Multimedia Browser Server')
    parser.add_argument('media_directory',
                       help='Directory containing media files to serve')
    parser.add_argument('--port', '-p',
                       type=int, default=5000,
                       help='Port to run the server on (default: 5000)')
    parser.add_argument('--host',
                       default='0.0.0.0',
                       help='Host to bind to (default: 0.0.0.0)')
    parser.add_argument('--debug',
                       action='store_true',
                       help='Enable debug mode')

    args = parser.parse_args()

    # Validate media directory
    if not os.path.exists(args.media_directory):
        print(f"Error: Media directory '{args.media_directory}' does not exist")
        sys.exit(1)

    if not os.path.isdir(args.media_directory):
        print(f"Error: '{args.media_directory}' is not a directory")
        sys.exit(1)

    # Initialize file manager
    global file_manager
    file_manager = MediaFileManager(args.media_directory)

    print(f"3D Multimedia Browser Server")
    print(f"Media directory: {os.path.abspath(args.media_directory)}")
    print(f"Supported image formats: {SUPPORTED_EXTENSIONS['images']}")
    print(f"Supported video formats: {SUPPORTED_EXTENSIONS['videos']}")
    print(f"Server running on http://{args.host}:{args.port}")
    print(f"API endpoints:")
    print(f"  GET  /api/files - List all media files")
    print(f"  GET  /api/search?pattern=<regex> - Search files")
    print(f"  POST /api/refresh - Refresh file list")
    print(f"  GET  /api/file/<path> - Serve media file")

    app.run(debug=args.debug, host=args.host, port=args.port)

if __name__ == '__main__':
    main()