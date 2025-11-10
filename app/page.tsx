"use client";

import React, { useState } from "react";
import { Button, Card, CardBody } from "@heroui/react";
import { Icon } from "@iconify/react";
import clsx from "clsx";

const cn = clsx;

import PDFViewer from "@/components/pdf-viewer";
import { title } from "@/components/primitives";
import { ThemeSwitch } from "@/components/theme-switch";

export default function Home() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file && file.type === "application/pdf") {
      setSelectedFile(file);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);

    const file = e.dataTransfer.files?.[0];
    if (file && file.type === "application/pdf") {
      setSelectedFile(file);
    }
  };

  const handleRemoveFile = () => {
    setSelectedFile(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  return (
    <section className="flex flex-col gap-4 py-8 md:py-10 h-[calc(100vh-200px)]">
      <ThemeSwitch />
      <div className="text-center">
        <span className={title()}>MD Consultoría SC&nbsp;</span>
        <br />
        <span className={title({ color: "violet" })}>Analizador de documentos con AI</span>
      </div>

      {!selectedFile ? (
        <Card
          className={cn(
            "w-full h-full transition-all cursor-pointer",
            isDragging ? "ring-2 ring-primary border-primary" : ""
          )}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          isPressable
          onPress={() => fileInputRef.current?.click()}
        >
          <CardBody className="flex flex-col items-center justify-center gap-4 p-8">
            <Icon
              className={cn(
                "text-default-300 transition-colors",
                isDragging ? "text-primary" : ""
              )}
              icon="solar:file-text-bold-duotone"
              width={80}
            />
            <div className="text-center">
              <p className="text-base font-semibold">
                {isDragging ? "Suelta tu PDF aquí" : "Sube un archivo PDF"}
              </p>
              <p className="text-sm text-default-500 mt-1">
                Arrastra y suelta o haz clic para seleccionar
              </p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf"
              className="hidden"
              onChange={handleFileSelect}
            />
          </CardBody>
        </Card>
      ) : (
        <div className="flex flex-col gap-4 h-full">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Icon className="text-primary" icon="solar:file-text-bold" width={24} />
              <div>
                <p className="text-sm font-medium">{selectedFile.name}</p>
                <p className="text-xs text-default-500">
                  {(selectedFile.size / 1024 / 1024).toFixed(2)} MB
                </p>
              </div>
            </div>
            <Button
              color="danger"
              variant="flat"
              size="sm"
              startContent={<Icon icon="solar:trash-bin-trash-linear" width={18} />}
              onPress={handleRemoveFile}
            >
              Eliminar
            </Button>
          </div>
          <PDFViewer file={selectedFile} className="flex-1 min-h-0" />
        </div>
      )}
    </section>
  );
}
