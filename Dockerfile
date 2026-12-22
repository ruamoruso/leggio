FROM nginx:alpine
COPY index.html app.js estrai.js segui.js /usr/share/nginx/html/
COPY vendor /usr/share/nginx/html/vendor
